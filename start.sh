#!/bin/bash
echo "🚀 Starting Graph RAG System..."

# Check Ollama
if ! ollama list | grep -q mistral; then
    echo "📦 Pulling Mistral model..."
    ollama pull mistral
fi

# Start Ollama in background if not running
if ! pgrep -f "ollama serve" > /dev/null; then
    echo "🤖 Starting Ollama server..."
    ollama serve &
    sleep 3
fi

# Install Python dependencies if needed
echo "🐍 Installing Python dependencies..."
pip3 install --break-system-packages -r requirements.txt 2>/dev/null || true

# Build knowledge graph if not exists
if [ ! -f "data/knowledge_graph_ollama.db" ]; then
    echo "🧠 Building knowledge graph..."
    cd scripts
    python3 ingest_reddit_data_ollama.py
    cd ..
fi

# Install Node.js dependencies
echo "📦 Installing Node.js dependencies..."
npm install

# Start the application
echo "🌐 Starting Next.js application..."
echo "📍 Application will be available at: http://localhost:3000"
echo ""
echo "To enable Graph RAG:"
echo "1. Open http://localhost:3000 in your browser"
echo "2. Click the '🧠 RAG Off' button to toggle to '🧠 RAG On'"
echo "3. Start chatting!"
echo ""
npm run dev
