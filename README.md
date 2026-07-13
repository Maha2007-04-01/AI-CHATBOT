# K-Hub AI Chatbot Web Application

A lightweight, responsive, and persistent chatbot web application built with Python/Flask on the backend, standard HTML/CSS/JavaScript on the frontend, and SQLite for data storage. The application integrates with the Google Gemini API using dynamic conversation context history retention.

---

## Features

1. **Clean Responsive UI**: Designed with CSS flexbox and media queries, featuring a collapsible sidebar drawer for mobile viewports.
2. **Text Input & Chat Panel**: Simple text input, dynamic auto-resizing text area, and instant send capabilities.
3. **Gemini AI Responses**: Connected to the `gemini-1.5-flash` model for fast and coherent text responses.
4. **Chat History Sidebar**: Displays previous conversations retrieved dynamically from SQLite.
5. **Context Retention**: Automatically passes the conversation's message history to the Gemini API during each request, allowing the AI to remember earlier statements in the chat session.
6. **New Conversation**: Dedicated button to instantly start a fresh thread. Empty threads are cleaned or default-initialized automatically.
7. **View Past Chats**: Allows users to select and reload any previous chat history from SQLite.
8. **Delete Chats**: Provides a delete icon next to each chat item in the sidebar, performing cascade deletions from the database.
9. **Secure & Lightweight Frontend**: Uses only vanilla JavaScript with a built-in XSS-safe HTML markdown processor for clean bolding, list rendering, italics, and code block formatting.
10. **Error Handling**: Graceful client-side alerts and visual error bubbles in the chat screen for configuration/server failures.

---

## Directory Structure

```text
AI CHATBOT/
├── app.py                  # Main Flask application (routes, Gemini API handling)
├── database.py             # SQLite helper functions (CRUD operations for chats/messages)
├── schema.sql              # Database schema tables, check constraints, and indexes
├── requirements.txt        # Python package dependencies
├── .env.example            # Environment variables template
├── README.md               # Setup and usage instructions
├── templates/
│   └── index.html          # Chat interface HTML layout
└── static/
    ├── css/
    │   └── style.css       # Responsive styling (colors, layout, animations)
    └── js/
        └── app.js          # Plain JavaScript client logic (API calls, UI state)
```

---

## Prerequisites

- **Python 3.8 or higher**
- A **Google Gemini API Key** (Get one from [Google AI Studio](https://aistudio.google.com/))

---

## Setup & Installation

1. **Extract or Clone** this project into your workspace directory.
2. **Open a Terminal** (PowerShell or Command Prompt) and navigate to the project directory.
3. **Install Dependencies**:
   ```bash
   pip install -r requirements.txt
   ```
4. **Configure Environment Variables**:
   - Duplicate the `.env.example` file and rename the copy to `.env`.
   - Open `.env` in a text editor.
   - Replace `your_api_key_here` with your actual Google Gemini API Key:
     ```env
     GEMINI_API_KEY=AIzaSy...
     ```

---

## Running the Application

1. **Start the Flask Server**:
   ```bash
   python app.py
   ```
2. **Open your Browser** and visit:
   ```text
   http://127.0.0.1:5000
   ```
3. **Start Chatting**:
   - The application will automatically create a new conversation thread on first load.
   - Type your prompt in the text area and press **Enter** (or click **Send**).
   - Use the **New Conversation** button to start separate chats.
   - Switch between conversations or delete them using the sidebar controls.

---

## Technical Implementation Details

- **Database**: The SQLite file `chatbot.db` is initialized automatically on startup. The schema enables foreign keys and uses `ON DELETE CASCADE` to clean up messages automatically whenever a conversation is deleted.
- **API Formats**: Standard `fetch` handles data transmission via JSON payloads (`/api/conversations` and `/api/conversations/<id>/messages`).
- **Markdown Processing**: Frontend formatting parses text patterns (`**bold**`, `*italic*`, ```code blocks```, inline `` `code` `` and `- bullet lists`) securely by escaping HTML inputs first to shield the client from cross-site scripting (XSS) risks.
