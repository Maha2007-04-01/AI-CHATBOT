import os
import re
import json
import uuid
import logging
import mimetypes
from flask import Flask, render_template, request, jsonify
from werkzeug.utils import secure_filename
from dotenv import load_dotenv
from google import genai
from google.genai import types

# Load database helper functions
from database import (
    init_db,
    create_conversation,
    save_message,
    get_conversations,
    get_messages,
    delete_conversation,
    update_conversation_title
)

# Load environment variables
load_dotenv()

# Configure logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")

app = Flask(__name__)

# Limit uploads to 25 MB
app.config['MAX_CONTENT_LENGTH'] = 25 * 1024 * 1024

# Upload storage configuration
UPLOAD_FOLDER = os.path.join(app.root_path, 'static', 'uploads')
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

IMAGE_EXTENSIONS = {'png', 'jpg', 'jpeg', 'gif', 'webp'}
PDF_EXTENSIONS = {'pdf'}
AUDIO_EXTENSIONS = {'mp3', 'wav', 'ogg', 'm4a', 'aac', 'webm'}
VIDEO_EXTENSIONS = {'mp4', 'mov', 'avi', 'webm', 'mkv'}
ALLOWED_EXTENSIONS = IMAGE_EXTENSIONS | PDF_EXTENSIONS | AUDIO_EXTENSIONS | VIDEO_EXTENSIONS

# Regex used to embed/extract attachment metadata inside a message's text content,
# so the existing `messages` table schema does not need to change.
ATTACHMENT_PATTERN = re.compile(r'\[\[ATTACHMENT:(.*?)\]\]', re.DOTALL)

# Initialize database
try:
    init_db()
    logging.info("SQLite database initialized successfully.")
except Exception as e:
    logging.error(f"Failed to initialize SQLite database: {e}")

# Configure Gemini API client (new google-genai SDK)
api_key = os.getenv("GEMINI_API_KEY")
client = None
if not api_key:
    logging.warning("GEMINI_API_KEY is not set. Chat features will not work without a valid API key.")
else:
    client = genai.Client(api_key=api_key)

# Latest stable Gemini model that supports text + multimodal chat
GEMINI_MODEL_NAME = "gemini-3.5-flash"


def extract_attachment(content):
    """
    Splits a stored message's content into (clean_text, attachment_dict_or_None).
    Attachment metadata is embedded as a [[ATTACHMENT:{...json...}]] marker.
    """
    if not content:
        return content, None

    match = ATTACHMENT_PATTERN.search(content)
    if not match:
        return content, None

    try:
        info = json.loads(match.group(1))
    except (json.JSONDecodeError, TypeError):
        info = None

    clean_text = ATTACHMENT_PATTERN.sub('', content).strip()
    return clean_text, info


@app.route('/')
def index():
    """
    Renders the main chat application interface.
    """
    return render_template('index.html')


@app.route('/api/conversations', methods=['GET'])
def list_conversations():
    """
    Retrieves all past conversations.
    """
    try:
        conversations = get_conversations()
        return jsonify(conversations), 200
    except Exception as e:
        logging.error(f"Error fetching conversations: {e}")
        return jsonify({"error": "Failed to fetch conversations"}), 500


@app.route('/api/conversations', methods=['POST'])
def new_conversation():
    """
    Creates a new conversation.
    """
    try:
        data = request.get_json() or {}
        title = data.get('title', 'New Conversation').strip()
        if not title:
            title = 'New Conversation'

        conv_id = create_conversation(title)
        return jsonify({"id": conv_id, "title": title}), 201
    except Exception as e:
        logging.error(f"Error creating conversation: {e}")
        return jsonify({"error": "Failed to create conversation"}), 500


@app.route('/api/conversations/<int:conversation_id>', methods=['DELETE'])
def remove_conversation(conversation_id):
    """
    Deletes a conversation and its messages.
    """
    try:
        delete_conversation(conversation_id)
        return jsonify({"success": True}), 200
    except Exception as e:
        logging.error(f"Error deleting conversation {conversation_id}: {e}")
        return jsonify({"error": "Failed to delete conversation"}), 500


@app.route('/api/conversations/<int:conversation_id>/messages', methods=['GET'])
def list_messages(conversation_id):
    """
    Retrieves all messages for a specific conversation.
    """
    try:
        messages = get_messages(conversation_id)
        return jsonify(messages), 200
    except Exception as e:
        logging.error(f"Error fetching messages for conversation {conversation_id}: {e}")
        return jsonify({"error": "Failed to fetch messages"}), 500


@app.route('/api/upload', methods=['POST'])
def upload_file():
    """
    Accepts a single multipart file upload (image, PDF, audio, or video),
    validates its extension, and saves it under static/uploads/.
    """
    if 'file' not in request.files:
        return jsonify({"error": "No file part in the request"}), 400

    file = request.files['file']
    if file.filename == '':
        return jsonify({"error": "No file selected"}), 400

    ext = file.filename.rsplit('.', 1)[-1].lower() if '.' in file.filename else ''
    if ext not in ALLOWED_EXTENSIONS:
        return jsonify({"error": f"File type '.{ext}' is not supported"}), 400

    unique_name = f"{uuid.uuid4().hex}_{secure_filename(file.filename)}"
    save_path = os.path.join(UPLOAD_FOLDER, unique_name)

    try:
        file.save(save_path)
    except Exception as e:
        logging.error(f"Error saving uploaded file: {e}")
        return jsonify({"error": "Failed to save uploaded file"}), 500

    mime_type = file.mimetype or mimetypes.guess_type(save_path)[0] or 'application/octet-stream'
    file_size = os.path.getsize(save_path)

    logging.info(f"Uploaded file saved: {unique_name} ({mime_type}, {file_size} bytes)")

    return jsonify({
        "file_path": f"uploads/{unique_name}",
        "url": f"/static/uploads/{unique_name}",
        "file_name": file.filename,
        "mime_type": mime_type,
        "size": file_size
    }), 201


@app.route('/api/conversations/<int:conversation_id>/messages', methods=['POST'])
def send_user_message(conversation_id):
    """
    Saves the user's message (and optional attachment reference), constructs the
    conversation history for Gemini, sends it to the API, saves the response,
    and returns it.
    """
    if not client:
        return jsonify({"error": "GEMINI_API_KEY is not configured on the server. Please check your .env file."}), 500

    try:
        data = request.get_json()
        if not data:
            return jsonify({"error": "Message field is required"}), 400

        user_message_content = (data.get('message') or '').strip()
        file_path = data.get('file_path')

        if not user_message_content and not file_path:
            return jsonify({"error": "Message cannot be empty"}), 400

        # Resolve and validate any attached file (defends against path traversal
        # by only ever trusting the basename, resolved against our uploads folder).
        file_bytes = None
        mime_type = None
        attachment_info = None

        if file_path:
            safe_name = os.path.basename(file_path)
            full_path = os.path.join(UPLOAD_FOLDER, safe_name)

            if not os.path.isfile(full_path):
                return jsonify({"error": "Uploaded file not found. Please upload it again."}), 400

            mime_type = data.get('mime_type') or mimetypes.guess_type(full_path)[0] or 'application/octet-stream'
            original_name = data.get('file_name') or safe_name

            attachment_info = {
                "url": f"/static/uploads/{safe_name}",
                "name": original_name,
                "mime_type": mime_type
            }

            with open(full_path, 'rb') as f:
                file_bytes = f.read()

        # Build the text actually persisted to SQLite, embedding attachment
        # metadata as a marker so the schema doesn't need to change.
        if attachment_info:
            marker = json.dumps(attachment_info, separators=(',', ':'))
            if user_message_content:
                content_to_save = f"{user_message_content}\n[[ATTACHMENT:{marker}]]"
            else:
                content_to_save = f"[[ATTACHMENT:{marker}]]"
        else:
            content_to_save = user_message_content

        # Save user message to database
        save_message(conversation_id, 'user', content_to_save)

        # Retrieve full message history to provide context to the Gemini API
        db_messages = get_messages(conversation_id)

        # Format history for the google-genai SDK. The most recent user turn is
        # sent as multimodal parts (file bytes + text) when an attachment exists;
        # all earlier turns are sent as plain text (with a placeholder for any
        # attachments they contained, since we don't resend old file bytes).
        gemini_history = []
        last_index = len(db_messages) - 1

        for i, msg in enumerate(db_messages):
            clean_text, attach = extract_attachment(msg['content'])
            is_current_turn = (i == last_index and msg['sender'] == 'user' and file_bytes is not None)

            if is_current_turn:
                parts = [types.Part.from_bytes(data=file_bytes, mime_type=mime_type)]
                if clean_text:
                    parts.append(types.Part.from_text(text=clean_text))
                gemini_history.append(types.Content(role='user', parts=parts))
            else:
                if clean_text:
                    display_text = clean_text
                elif attach:
                    display_text = f"[Attached file: {attach.get('name', 'file')}]"
                else:
                    display_text = ' '
                gemini_history.append(types.Content(role=msg['sender'], parts=[types.Part.from_text(text=display_text)]))

        # Update conversation title if it is still the default "New Conversation"
        # We set it to the first few words of the first user message
        if len(db_messages) <= 2:
            conversations = get_conversations()
            current_conv = next((c for c in conversations if c['id'] == conversation_id), None)
            if current_conv and current_conv['title'] == 'New Conversation':
                title_source = user_message_content or (attachment_info['name'] if attachment_info else 'New Conversation')
                new_title = title_source[:40] + '...' if len(title_source) > 40 else title_source
                update_conversation_title(conversation_id, new_title)
                logging.info(f"Updated conversation {conversation_id} title to: {new_title}")

        # Send request to Gemini API using the client-based SDK
        response = client.models.generate_content(
            model=GEMINI_MODEL_NAME,
            contents=gemini_history
        )

        if not response or not response.text:
            raise ValueError("Empty response received from Gemini API.")

        model_response_content = response.text

        # Save model response to database
        save_message(conversation_id, 'model', model_response_content)

        return jsonify({
            "sender": "model",
            "content": model_response_content
        }), 201

    except Exception as e:
        logging.error(f"Error during message processing for conversation {conversation_id}: {e}")
        return jsonify({"error": f"Failed to get AI response: {str(e)}"}), 500


@app.errorhandler(413)
def file_too_large(e):
    return jsonify({"error": "File is too large. Maximum upload size is 25MB."}), 413


if __name__ == '__main__':
    port = int(os.getenv("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=True)