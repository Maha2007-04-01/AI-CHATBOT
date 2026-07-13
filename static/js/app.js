// State management
let currentConversationId = null;
let pendingAttachment = null; // { file_path, url, file_name, mime_type, size }
let recognition = null;
let isRecording = false;

// DOM Elements
const sidebar = document.getElementById('sidebar');
const menuBtn = document.getElementById('menu-btn');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');
const newChatBtn = document.getElementById('new-chat-btn');
const conversationsList = document.getElementById('conversations-list');
const messagesContainer = document.getElementById('messages-container');
const chatForm = document.getElementById('chat-form');
const messageInput = document.getElementById('message-input');
const sendBtn = document.getElementById('send-btn');
const attachBtn = document.getElementById('attach-btn');
const fileInput = document.getElementById('file-input');
const micBtn = document.getElementById('mic-btn');
const attachmentPreview = document.getElementById('attachment-preview');
const attachmentPreviewThumb = document.getElementById('attachment-preview-thumb');
const attachmentPreviewName = document.getElementById('attachment-preview-name');
const attachmentPreviewSize = document.getElementById('attachment-preview-size');
const attachmentRemoveBtn = document.getElementById('attachment-remove-btn');

// Marker used by the backend to embed attachment metadata inside message content
const ATTACHMENT_PATTERN = /\[\[ATTACHMENT:([\s\S]*?)\]\]/;

// Initialize application
document.addEventListener('DOMContentLoaded', () => {
    loadConversations();
    setupEventListeners();
    setupSpeechRecognition();
});

// Setup event listeners
function setupEventListeners() {
    // Toggle Sidebar on mobile
    menuBtn.addEventListener('click', toggleSidebar);
    sidebarBackdrop.addEventListener('click', closeSidebar);

    // New Conversation
    newChatBtn.addEventListener('click', startNewConversation);

    // Message form submit
    chatForm.addEventListener('submit', handleFormSubmit);

    // Input auto-resize and Enter key handling
    messageInput.addEventListener('input', autoResizeInput);
    messageInput.addEventListener('keydown', handleInputKeydown);

    // Attachment handling
    attachBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', handleFileSelected);
    attachmentRemoveBtn.addEventListener('click', clearAttachment);

    // Microphone dictation
    micBtn.addEventListener('click', toggleSpeechRecognition);
}

// Sidebar Drawer operations (Mobile)
function toggleSidebar() {
    sidebar.classList.toggle('open');
    sidebarBackdrop.classList.toggle('open');
}

function closeSidebar() {
    sidebar.classList.remove('open');
    sidebarBackdrop.classList.remove('open');
}

// Auto-resizes the input textarea as user types
function autoResizeInput() {
    messageInput.style.height = 'auto';
    messageInput.style.height = (messageInput.scrollHeight) + 'px';
}

// Submits on Enter, allows Shift+Enter for new lines
function handleInputKeydown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        chatForm.requestSubmit();
    }
}

/* ============================
   Speech Recognition (Mic)
   ============================ */
function setupSpeechRecognition() {
    const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognitionAPI) {
        // Browser doesn't support it — hide the mic button gracefully
        micBtn.style.display = 'none';
        return;
    }

    recognition = new SpeechRecognitionAPI();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';

    recognition.addEventListener('result', (event) => {
        const transcript = Array.from(event.results)
            .map(result => result[0].transcript)
            .join(' ');

        const existing = messageInput.value.trim();
        messageInput.value = existing ? `${existing} ${transcript}` : transcript;
        autoResizeInput();
    });

    recognition.addEventListener('end', () => {
        isRecording = false;
        micBtn.classList.remove('recording');
    });

    recognition.addEventListener('error', (event) => {
        console.error('Speech recognition error:', event.error);
        isRecording = false;
        micBtn.classList.remove('recording');
    });
}

function toggleSpeechRecognition() {
    if (!recognition || messageInput.disabled) return;

    if (isRecording) {
        recognition.stop();
        isRecording = false;
        micBtn.classList.remove('recording');
    } else {
        try {
            recognition.start();
            isRecording = true;
            micBtn.classList.add('recording');
        } catch (error) {
            console.error('Could not start speech recognition:', error);
        }
    }
}

/* ============================
   File Attachment Handling
   ============================ */
async function handleFileSelected() {
    const file = fileInput.files[0];
    if (!file) return;

    const MAX_SIZE = 25 * 1024 * 1024; // 25MB, matches server-side limit
    if (file.size > MAX_SIZE) {
        alert('File is too large. Maximum upload size is 25MB.');
        fileInput.value = '';
        return;
    }

    const formData = new FormData();
    formData.append('file', file);

    attachBtn.disabled = true;

    try {
        const response = await fetch('/api/upload', {
            method: 'POST',
            body: formData
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || 'Failed to upload file');
        }

        pendingAttachment = data;
        showAttachmentPreview(data);
    } catch (error) {
        console.error('Error uploading file:', error);
        alert(`Upload failed: ${error.message}`);
        fileInput.value = '';
    } finally {
        attachBtn.disabled = false;
    }
}

function showAttachmentPreview(attachment) {
    attachmentPreviewThumb.innerHTML = '';

    if (attachment.mime_type && attachment.mime_type.startsWith('image/')) {
        const img = document.createElement('img');
        img.src = attachment.url;
        img.alt = attachment.file_name;
        attachmentPreviewThumb.appendChild(img);
    } else {
        attachmentPreviewThumb.textContent = fileIconFor(attachment.mime_type);
    }

    attachmentPreviewName.textContent = attachment.file_name;
    attachmentPreviewSize.textContent = formatFileSize(attachment.size);
    attachmentPreview.hidden = false;
}

function clearAttachment() {
    pendingAttachment = null;
    fileInput.value = '';
    attachmentPreview.hidden = true;
    attachmentPreviewThumb.innerHTML = '';
}

function fileIconFor(mimeType) {
    if (!mimeType) return '📄';
    if (mimeType.startsWith('image/')) return '🖼️';
    if (mimeType === 'application/pdf') return '📕';
    if (mimeType.startsWith('audio/')) return '🎵';
    if (mimeType.startsWith('video/')) return '🎬';
    return '📄';
}

function formatFileSize(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Splits stored message content into { text, attachment } using the backend's marker
function extractAttachment(content) {
    if (!content) return { text: content, attachment: null };

    const match = content.match(ATTACHMENT_PATTERN);
    if (!match) return { text: content, attachment: null };

    let attachment = null;
    try {
        attachment = JSON.parse(match[1]);
    } catch (e) {
        attachment = null;
    }

    const text = content.replace(ATTACHMENT_PATTERN, '').trim();
    return { text, attachment };
}

// Builds the DOM for an attachment shown inside a message bubble
function buildAttachmentElement(attachment) {
    const wrapper = document.createElement('div');
    wrapper.className = 'message-attachment';

    if (attachment.mime_type && attachment.mime_type.startsWith('image/')) {
        const img = document.createElement('img');
        img.src = attachment.url;
        img.alt = attachment.name || 'Uploaded image';
        img.className = 'message-attachment-image';
        wrapper.appendChild(img);
    } else {
        const link = document.createElement('a');
        link.href = attachment.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'message-attachment-file';
        link.innerHTML = `<span class="attachment-file-icon">${fileIconFor(attachment.mime_type)}</span><span class="attachment-file-name">${escapeHtml(attachment.name || 'Attached file')}</span>`;
        wrapper.appendChild(link);
    }

    return wrapper;
}

function escapeHtml(text) {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

// Fetch and render conversations list
async function loadConversations() {
    try {
        const response = await fetch('/api/conversations');
        if (!response.ok) throw new Error('Failed to fetch conversations');

        const conversations = await response.json();
        renderConversationsList(conversations);

        // Auto-select the first conversation if none is active, or auto-create a new one
        if (currentConversationId === null) {
            if (conversations.length > 0) {
                selectConversation(conversations[0].id);
            } else {
                startNewConversation();
            }
        }
    } catch (error) {
        console.error('Error loading conversations:', error);
    }
}

// Render the list of conversations in the sidebar
function renderConversationsList(conversations) {
    conversationsList.innerHTML = '';

    if (conversations.length === 0) {
        conversationsList.innerHTML = '<div class="section-title" style="text-transform: none; padding-top: 1rem;">No conversations yet</div>';
        return;
    }

    conversations.forEach(conv => {
        const convItem = document.createElement('div');
        convItem.className = `conversation-item ${conv.id === currentConversationId ? 'active' : ''}`;
        convItem.setAttribute('data-id', conv.id);

        // Click item -> Select conversation
        convItem.addEventListener('click', (e) => {
            // Prevent trigger selection when clicking delete button
            if (e.target.closest('.delete-chat-btn')) return;
            selectConversation(conv.id);
        });

        const titleSpan = document.createElement('span');
        titleSpan.className = 'conversation-title';
        titleSpan.textContent = conv.title;

        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'delete-chat-btn';
        deleteBtn.setAttribute('aria-label', `Delete conversation: ${conv.title}`);
        deleteBtn.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
            </svg>
        `;
        deleteBtn.addEventListener('click', () => handleDeleteConversation(conv.id));

        convItem.appendChild(titleSpan);
        convItem.appendChild(deleteBtn);
        conversationsList.appendChild(convItem);
    });
}

// Select/load a conversation
async function selectConversation(id) {
    currentConversationId = id;

    // Highlight active in sidebar
    document.querySelectorAll('.conversation-item').forEach(item => {
        if (parseInt(item.getAttribute('data-id')) === id) {
            item.classList.add('active');
        } else {
            item.classList.remove('active');
        }
    });

    // Close mobile drawer on item click
    closeSidebar();

    // Reset any pending attachment from a previous conversation
    clearAttachment();

    // Enable input elements
    messageInput.disabled = false;
    messageInput.placeholder = "Type a message...";
    sendBtn.disabled = false;
    micBtn.disabled = false;
    attachBtn.disabled = false;
    messageInput.focus();

    // Show loading state in messages area
    messagesContainer.innerHTML = `
        <div class="welcome-screen">
            <div class="typing-indicator">
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
            </div>
            <p>Loading messages...</p>
        </div>
    `;

    try {
        const response = await fetch(`/api/conversations/${id}/messages`);
        if (!response.ok) throw new Error('Failed to load messages');

        const messages = await response.json();
        renderMessages(messages);
    } catch (error) {
        console.error('Error loading messages:', error);
        messagesContainer.innerHTML = `
            <div class="welcome-screen">
                <div class="welcome-icon">⚠️</div>
                <h2>Error Loading Chat</h2>
                <p>${error.message}. Please try again.</p>
            </div>
        `;
    }
}

// Start a new conversation
async function startNewConversation() {
    try {
        const response = await fetch('/api/conversations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: 'New Conversation' })
        });

        if (!response.ok) throw new Error('Failed to create new conversation');

        const newConv = await response.json();
        await loadConversations();
        selectConversation(newConv.id);
    } catch (error) {
        console.error('Error starting conversation:', error);
        alert('Failed to start a new conversation. Please try again.');
    }
}

// Delete a conversation
async function handleDeleteConversation(id) {
    if (!confirm('Are you sure you want to delete this conversation? This will delete all messages permanently.')) {
        return;
    }

    try {
        const response = await fetch(`/api/conversations/${id}`, {
            method: 'DELETE'
        });

        if (!response.ok) throw new Error('Failed to delete conversation');

        if (currentConversationId === id) {
            // Reset chat state if we deleted the open chat
            currentConversationId = null;
            messageInput.disabled = true;
            messageInput.value = '';
            messageInput.placeholder = "Select or start a conversation to type...";
            sendBtn.disabled = true;
            micBtn.disabled = true;
            attachBtn.disabled = true;
            clearAttachment();
            renderWelcomeScreen();
        }

        loadConversations();
    } catch (error) {
        console.error('Error deleting conversation:', error);
        alert('Failed to delete the conversation. Please try again.');
    }
}

// Render welcome screen when no chat is active
function renderWelcomeScreen() {
    messagesContainer.innerHTML = `
        <div class="welcome-screen" id="welcome-screen">
            <div class="welcome-icon">💬</div>
            <h2>K-Hub AI Chatbot</h2>
            <p>Start a new conversation or select an existing one from the sidebar to chat with the Gemini AI.</p>
        </div>
    `;
}

// Render messages inside the messages area
function renderMessages(messages) {
    if (messages.length === 0) {
        messagesContainer.innerHTML = `
            <div class="welcome-screen">
                <div class="welcome-icon">⚡</div>
                <h2>Conversation Started</h2>
                <p>Send a message to begin chatting with Gemini AI!</p>
            </div>
        `;
        return;
    }

    messagesContainer.innerHTML = '';
    messages.forEach(msg => {
        appendMessageUI(msg.sender, msg.content);
    });
    scrollToBottom();
}

// Append a single message bubble to the messages list
function appendMessageUI(sender, content, isError = false, attachmentOverride = null) {
    const row = document.createElement('div');
    row.className = `message-row ${sender}`;

    const senderLabel = document.createElement('div');
    senderLabel.className = 'message-sender';
    senderLabel.textContent = sender === 'user' ? 'You' : 'Gemini';

    const bubble = document.createElement('div');
    bubble.className = `message-bubble ${isError ? 'error-bubble' : ''}`;

    // Attachments are either embedded in the stored content (via marker) or
    // passed directly for the optimistic render of a just-sent message.
    const { text, attachment } = extractAttachment(content);
    const resolvedAttachment = attachmentOverride || attachment;

    if (resolvedAttachment) {
        bubble.appendChild(buildAttachmentElement(resolvedAttachment));
    }

    if (text) {
        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';
        contentDiv.innerHTML = formatMarkdown(text);
        bubble.appendChild(contentDiv);
    }

    row.appendChild(senderLabel);
    row.appendChild(bubble);
    messagesContainer.appendChild(row);
}

// Handle message submission
async function handleFormSubmit(e) {
    e.preventDefault();

    if (!currentConversationId) return;

    const messageText = messageInput.value.trim();
    const attachment = pendingAttachment;

    // Must have either text or an attachment
    if (!messageText && !attachment) return;

    // Clear input immediately and reset input height
    messageInput.value = '';
    messageInput.style.height = 'auto';

    // Disable input while request is processing
    messageInput.disabled = true;
    sendBtn.disabled = true;
    attachBtn.disabled = true;
    micBtn.disabled = true;

    // Remove welcome screen if it is the first message
    const welcome = document.getElementById('welcome-screen');
    if (welcome) welcome.remove();

    // Render user message in UI immediately (with attachment preview if any)
    appendMessageUI('user', messageText, false, attachment ? {
        url: attachment.url,
        name: attachment.file_name,
        mime_type: attachment.mime_type
    } : null);
    scrollToBottom();

    // Clear the composer's attachment state now that it's been "sent" visually
    clearAttachment();

    // Show typing indicator
    const typingIndicator = appendTypingIndicator();
    scrollToBottom();

    try {
        const payload = { message: messageText };
        if (attachment) {
            payload.file_path = attachment.file_path;
            payload.file_name = attachment.file_name;
            payload.mime_type = attachment.mime_type;
        }

        const response = await fetch(`/api/conversations/${currentConversationId}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        // Remove typing indicator
        typingIndicator.remove();

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || 'Server error occurred');
        }

        // Render AI message in UI
        appendMessageUI('model', data.content);

        // Refresh conversations to reflect title updates (if first message)
        loadConversations();
    } catch (error) {
        console.error('Error sending message:', error);
        appendMessageUI('model', `Error: ${error.message}`, true);
    } finally {
        // Re-enable input and buttons
        messageInput.disabled = false;
        sendBtn.disabled = false;
        attachBtn.disabled = false;
        micBtn.disabled = false;
        messageInput.focus();
        scrollToBottom();
    }
}

// Add typing indicator bubble
function appendTypingIndicator() {
    const row = document.createElement('div');
    row.className = 'message-row model';
    row.id = 'typing-indicator-row';

    const senderLabel = document.createElement('div');
    senderLabel.className = 'message-sender';
    senderLabel.textContent = 'Gemini';

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';

    const indicator = document.createElement('div');
    indicator.className = 'typing-indicator';
    indicator.innerHTML = `
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
    `;

    bubble.appendChild(indicator);
    row.appendChild(senderLabel);
    row.appendChild(bubble);
    messagesContainer.appendChild(row);
    return row;
}

// Auto-scroll chat area to bottom
function scrollToBottom() {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// Markdown Formatter (Lightweight, robust, and XSS safe)
function formatMarkdown(text) {
    // 1. Escape HTML tags to prevent XSS
    let escaped = text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

    // 2. Format code blocks: ```code```
    escaped = escaped.replace(/```([\s\S]*?)```/g, (match, code) => {
        return `<pre><code>${code.trim()}</code></pre>`;
    });

    // 3. Format inline code: `code`
    escaped = escaped.replace(/`([^`]+)`/g, '<code>$1</code>');

    // 4. Format bold text: **text**
    escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    // 5. Format italic text: *text*
    escaped = escaped.replace(/\*([^*]+)\*/g, '<em>$1</em>');

    // 6. Handle lists (bullet points starting with - or *)
    let lines = escaped.split('\n');
    let inList = false;
    for (let i = 0; i < lines.length; i++) {
        let line = lines[i].trim();
        if (line.startsWith('- ') || line.startsWith('* ')) {
            let itemContent = line.substring(2);
            if (!inList) {
                lines[i] = '<ul><li>' + itemContent + '</li>';
                inList = true;
            } else {
                lines[i] = '<li>' + itemContent + '</li>';
            }
        } else {
            if (inList) {
                lines[i] = '</ul>' + lines[i];
                inList = false;
            }
        }
    }
    if (inList) {
        lines[lines.length - 1] += '</ul>';
    }

    escaped = lines.join('\n');

    // 7. Convert double newlines to paragraphs, single newlines to breaks
    // but avoid formatting text inside pre-formatted blocks
    let blocks = escaped.split(/(<pre>[\s\S]*?<\/pre>)/g);
    for (let i = 0; i < blocks.length; i++) {
        if (!blocks[i].startsWith('<pre>')) {
            blocks[i] = blocks[i].replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>');
            blocks[i] = '<p>' + blocks[i] + '</p>';
            // Clean empty paragraphs
            blocks[i] = blocks[i].replace(/<p><\/p>/g, '');
        }
    }

    return blocks.join('');
}
