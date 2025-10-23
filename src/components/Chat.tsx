'use client'

import { useState, useRef, useEffect, ReactNode, useCallback } from 'react'
// TODO: Fix chat ingestion - it's not processing messages correctly
import ReactMarkdown from 'react-markdown'
import { Highlight, themes } from 'prism-react-renderer'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import SystemPromptManager from './SystemPromptManager'
import { Settings, Copy, Volume2, Play, AudioWaveform, ChevronDown, MessageSquare, Plus, Speaker, Trash2 } from 'lucide-react'
import { voiceProcessor } from '@/utils/VoiceProcessor'

interface Message {
  role: 'user' | 'assistant'
  content: string
  error?: string
  retryCount?: number
  isThinking?: boolean
}

interface OllamaModel {
  name: string
  size: number
  modified_at: string
}

interface ChatSession {
  id: string
  title: string
  messages: Message[]
  model: string
  promptId: string
  createdAt: number
  updatedAt: number
}

interface SystemPrompt {
  id: string
  name: string
  content: string
  createdAt: string
  updatedAt: string
}

const CodeBlock = ({ className, children }: { className?: string; children?: ReactNode }) => {
  const language = className?.replace('language-', '') || 'text'
  const copyCode = async () => {
    await navigator.clipboard.writeText(String(children || ''))
  }
  return (
    <div className="relative bg-slate-900 rounded-md p-4 my-2">
      <Button
        variant="ghost"
        size="sm"
        className="absolute top-2 right-2 h-6 w-6 p-0 text-white hover:bg-slate-700"
        onClick={copyCode}
        title="Copy code"
      >
        <Copy className="h-3 w-3" />
      </Button>
      <Highlight
        theme={themes.oneDark}
        code={String(children).replace(/\n$/, '')}
        language={language as any}
      >
        {({ style, className: className2, tokens, getLineProps, getTokenProps }) => (
          <pre style={style} className={className2}>
            {tokens.map((line, i) => (
              <div key={i} {...getLineProps({ line })}>
                {line.map((token, key) => (
                  <span key={key} {...getTokenProps({ token })} />
                ))}
              </div>
            ))}
          </pre>
        )}
      </Highlight>
    </div>
  )
}

const components = {
  code: (props: any) => {
    const { inline, className, children } = props
    return !inline ? (
      <CodeBlock className={className}>
        {children}
      </CodeBlock>
    ) : (
      <code className="bg-slate-200 dark:bg-slate-800 px-1 py-0.5 rounded text-sm font-mono">
        {children}
      </code>
    );
  },
};

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [models, setModels] = useState<OllamaModel[]>([])
  const [selectedModel, setSelectedModel] = useState<string>('granite4:micro-h')
  const [isEditorOpen, setIsEditorOpen] = useState(false)
  const [selectedPromptId, setSelectedPromptId] = useState<string>('default')
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [selectedVoice, setSelectedVoice] = useState<string>('')
  const [playingMessageId, setPlayingMessageId] = useState<number | null>(null)
  const [voiceEnhancement, setVoiceEnhancement] = useState<boolean>(true)
  const [autoPlayEnabled, setAutoPlayEnabled] = useState<boolean>(false)
  const [inputRows, setInputRows] = useState<number>(3)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const wasNearBottomRef = useRef(true)
  const [isNearBottom, setIsNearBottom] = useState(true)
  const [isUserScrolling, setIsUserScrolling] = useState(false)
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [isHistoryOpen, setIsHistoryOpen] = useState(false)
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [systemPrompts, setSystemPrompts] = useState<SystemPrompt[]>([])

  const scrollToBottomForced = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [])

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value)
    const lines = e.target.value.split('\n').length
    setInputRows(Math.min(Math.max(lines, 3), 5))
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage(e as any)
    }
  }

  const stopGeneration = () => {
    abortControllerRef.current?.abort()
    setIsLoading(false)
  }

  const handleScroll = useCallback(() => {
    const element = messagesContainerRef.current
    if (!element) return
    const { scrollTop, scrollHeight, clientHeight } = element
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight
    const isNear = distanceFromBottom < 100
    if (wasNearBottomRef.current && !isNear) {
      setIsUserScrolling(true)
    }
    wasNearBottomRef.current = isNear
    if (isNear) {
      setIsUserScrolling(false)
    }
    setIsNearBottom(isNear)
  }, [])

  const autoScrollToBottom = useCallback(() => {
    if (isNearBottom && !isUserScrolling) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [isNearBottom, isUserScrolling])

  const loadSessions = () => {
    const saved = localStorage.getItem('chat-sessions')
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as ChatSession[]
        console.log('Loading sessions:', parsed.length, 'sessions')
        parsed.forEach((s, i) => console.log(`Session ${i}: ${s.id} - ${s.title} - ${s.messages.length} messages`))
        setSessions(parsed)
        if (parsed.length > 0) {
          const last = parsed[0]
          setMessages(last.messages)
          setSelectedModel(last.model)
          setSelectedPromptId(last.promptId)
          setCurrentSessionId(last.id)
        } else {
          createNewSession()
        }
      } catch (error) {
        console.error('Error parsing saved sessions:', error)
        createNewSession()
      }
    } else {
      createNewSession()
    }
  }

  const saveSession = () => {
    if (!currentSessionId) return
    const updated = sessions.map(s => s.id === currentSessionId ? { ...s, messages, model: selectedModel, promptId: selectedPromptId, updatedAt: Date.now() } : s)
    setSessions(updated)
    localStorage.setItem('chat-sessions', JSON.stringify(updated))
  }

  const createNewSession = () => {
    const newSession: ChatSession = {
      id: 'session-' + Date.now(),
      title: 'New Chat',
      messages: [],
      model: selectedModel,
      promptId: selectedPromptId,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    setSessions(prev => [newSession, ...prev])
    setCurrentSessionId(newSession.id)
    setMessages([])

    // Save all sessions, not just the current one
    const saved = localStorage.getItem('chat-sessions')
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as ChatSession[]
        const updated = [newSession, ...parsed]
        setSessions(updated)
        localStorage.setItem('chat-sessions', JSON.stringify(updated))
      } catch {
        // Fallback if parsing fails
        localStorage.setItem('chat-sessions', JSON.stringify([newSession]))
      }
    } else {
      localStorage.setItem('chat-sessions', JSON.stringify([newSession]))
    }
  }

  const clearCurrentChat = () => {
    if (messages.length === 0) return
    if (confirm('Are you sure you want to clear the current chat? This action cannot be undone.')) {
      setMessages([])
      // Update the current session with empty messages
      const updatedSessions = sessions.map(s =>
        s.id === currentSessionId ? { ...s, messages: [], updatedAt: Date.now() } : s
      )
      setSessions(updatedSessions)
      localStorage.setItem('chat-sessions', JSON.stringify(updatedSessions))
    }
  }

  const switchSession = (sessionId: string) => {
    const session = sessions.find(s => s.id === sessionId)
    if (!session) return
    setCurrentSessionId(sessionId)
    setMessages(session.messages)
    setSelectedModel(session.model)
    setSelectedPromptId(session.promptId)
    setIsHistoryOpen(false)
  }

  const startRenaming = (sessionId: string, currentTitle: string) => {
    setEditingSessionId(sessionId)
    setEditingTitle(currentTitle)
  }

  const saveRenaming = () => {
    if (!editingSessionId || !editingTitle.trim()) return

    const updated = sessions.map(s =>
      s.id === editingSessionId ? { ...s, title: editingTitle.trim() } : s
    )
    setSessions(updated)
    localStorage.setItem('chat-sessions', JSON.stringify(updated))
    setEditingSessionId(null)
    setEditingTitle('')
  }

  const cancelRenaming = () => {
    setEditingSessionId(null)
    setEditingTitle('')
  }

  const deleteSession = (sessionId: string) => {
    const updated = sessions.filter(s => s.id !== sessionId)

    if (currentSessionId === sessionId) {
      if (updated.length > 0) {
        // Switch to the first remaining session
        const nextSession = updated[0]
        setCurrentSessionId(nextSession.id)
        setMessages(nextSession.messages)
        setSelectedModel(nextSession.model)
        setSelectedPromptId(nextSession.promptId)
        setSessions(updated)
        localStorage.setItem('chat-sessions', JSON.stringify(updated))
        setIsHistoryOpen(false)
      } else {
        // No sessions left, create a new one
        const newSessionId = 'session-' + Date.now()
        const newSession = {
          id: newSessionId,
          title: 'New Chat',
          messages: [],
          model: selectedModel,
          promptId: selectedPromptId,
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
        setSessions([newSession])
        setCurrentSessionId(newSessionId)
        setMessages([])
        localStorage.setItem('chat-sessions', JSON.stringify([newSession]))
        setIsHistoryOpen(false)
      }
    } else {
      setSessions(updated)
      localStorage.setItem('chat-sessions', JSON.stringify(updated))
    }
  }

  const copyToClipboard = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content)
      // Could add toast notification here if desired
    } catch (error) {
      console.error('Failed to copy to clipboard:', error)
    }
  }

  const speakMessage = async (content: string, messageIndex: number) => {
    if (!('speechSynthesis' in window)) {
      alert('Text-to-speech is not supported in your browser.')
      return
    }

    // Stop any currently playing TTS
    if (speechSynthesis.speaking) {
      speechSynthesis.cancel()
    }

    if (playingMessageId === messageIndex) {
      setPlayingMessageId(null)
      return
    }

    const utterance = new SpeechSynthesisUtterance(content)

    // Set the selected voice
    const selectedVoiceObj = voices.find(voice => voice.voiceURI === selectedVoice)
    if (selectedVoiceObj) {
      utterance.voice = selectedVoiceObj
    }

    // Apply voice enhancement if enabled
    if (voiceEnhancement) {
      await voiceProcessor.enhanceSpeech(utterance, content)
    }

    utterance.onstart = () => {
      setPlayingMessageId(messageIndex)
    }

    utterance.onend = () => {
      setPlayingMessageId(null)
    }

    utterance.onerror = () => {
      setPlayingMessageId(null)
    }

    speechSynthesis.speak(utterance)
  }



  useEffect(() => {
    setTimeout(() => autoScrollToBottom(), 0)
  }, [messages, autoScrollToBottom])

  useEffect(() => {
    const fetchModels = async () => {
      try {
        const response = await fetch('/api/models')
        if (response.ok) {
          const data = await response.json()
          if (data.models) {
            setModels(data.models)
          }
        }
      } catch (error) {
        console.error('Failed to fetch models:', error)
      }
    }

    fetchModels()
  }, [])

  useEffect(() => {
    const loadVoices = () => {
      const availableVoices = speechSynthesis.getVoices()
      setVoices(availableVoices)
      if (availableVoices.length > 0 && !selectedVoice) {
        setSelectedVoice(availableVoices[0].voiceURI)
      }
    }

    loadVoices()
    speechSynthesis.addEventListener('voiceschanged', loadVoices)

    return () => {
      speechSynthesis.removeEventListener('voiceschanged', loadVoices)
    }
  }, [selectedVoice])

  useEffect(() => {
    const element = messagesContainerRef.current
    if (!element) return
    element.addEventListener('scroll', handleScroll)
    return () => element.removeEventListener('scroll', handleScroll)
  }, [handleScroll])

  useEffect(() => {
    loadSessions()
  }, [])

  const fetchSystemPrompts = async () => {
    try {
      const response = await fetch('/api/system-prompts')
      if (response.ok) {
        const data = await response.json()
        setSystemPrompts(data.prompts || [])
      } else {
        console.error('Failed to fetch system prompts')
      }
    } catch (error) {
      console.error('Error fetching system prompts:', error)
    }
  }

  useEffect(() => {
    fetchSystemPrompts()
  }, [])

  // Save session when model or prompt changes (but not on every message update)
  useEffect(() => {
    if (currentSessionId && sessions.length > 0 && !isLoading) {
      saveSession()
    }
  }, [selectedModel, selectedPromptId])

  // Save session when message thread is complete (not during streaming)
  useEffect(() => {
    if (currentSessionId && sessions.length > 0 && !isLoading && messages.length >= 2) {
      saveSession()
    }
  }, [messages])

  const sendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault()

    if (!input.trim() || isLoading) return

    const abortController = new AbortController()
    abortControllerRef.current = abortController

    const userMessage: Message = { role: 'user', content: input.trim() }
    setMessages(prev => [...prev, userMessage])
    setInput('')
    setInputRows(3)
    setIsLoading(true)
    setTimeout(() => inputRef.current?.focus(), 0)

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: userMessage.content,
          model: selectedModel,
          promptId: selectedPromptId
        }),
        signal: abortController.signal
      })

      if (!response.ok) {
        throw new Error('Failed to get response')
      }

      const reader = response.body?.getReader()
      if (!reader) {
        throw new Error('No response stream')
      }

      let assistantMessage = ''
      const assistantMessageObj: Message = { role: 'assistant', content: '' }
      setMessages(prev => [...prev, assistantMessageObj])

      const decoder = new TextDecoder()

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          const chunk = decoder.decode(value, { stream: true })
          const lines = chunk.split('\n')

          for (const line of lines) {
            if (line.trim() === '') continue

            try {
              const data = JSON.parse(line)
              // Handle Ollama's streaming response format
              if (data.message && data.message.content) {
                assistantMessage += data.message.content
                setMessages(prev => prev.map((msg, idx) =>
                  idx === prev.length - 1
                    ? { ...msg, content: assistantMessage }
                    : msg
                ))
              }
              // Stop when response is done
              if (data.done) {
                break
              }
            } catch {
              // Ignore parsing errors for incomplete JSON
            }
          }
        }
      } finally {
        reader.releaseLock()
      }

      // Auto-play if enabled
      if (autoPlayEnabled && assistantMessage.trim()) {
        speakMessage(assistantMessage, messages.length - 1)
      }

    } catch (error: any) {
      if (error.name !== 'AbortError') {
        console.error('Error sending message:', error)
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: 'Sorry, I encountered an error. Please make sure Ollama is running and try again.'
        }])
      }
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex flex-col h-screen max-w-4xl mx-auto p-4">
      <Card className="flex-1 flex flex-col">
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <CardTitle className="flex items-center gap-2">
                <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                BOT
              </CardTitle>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={createNewSession}
                  title="New Chat"
                  className="h-8 px-3"
                >
                  <Plus className="h-4 w-4 mr-1" />
                  New
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearCurrentChat}
                  title="Clear Current Chat"
                  className="h-8 px-3"
                  disabled={messages.length === 0 || isLoading}
                >
                  <Trash2 className="h-4 w-4 mr-1" />
                  Clear
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsHistoryOpen(true)}
                  title="Chat History"
                  className="h-8 px-3"
                >
                  <MessageSquare className="h-4 w-4 mr-1" />
                  History
                </Button>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              {/* System Prompt Group */}
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground hidden sm:inline">Prompt:</span>
                <Select value={selectedPromptId} onValueChange={setSelectedPromptId}>
                  <SelectTrigger className="w-48 h-8">
                    <SelectValue placeholder="Select prompt" />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {systemPrompts.map((prompt) => (
                      <SelectItem key={prompt.id} value={prompt.id}>
                        {prompt.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Voice Settings Group */}
              <div className="flex items-center gap-2">
                <Button
                  variant={voiceEnhancement ? "default" : "outline"}
                  size="sm"
                  onClick={() => setVoiceEnhancement(!voiceEnhancement)}
                  title={voiceEnhancement ? "Disable voice enhancement" : "Enable voice enhancement"}
                  className="h-8 px-3"
                >
                  <AudioWaveform className="h-4 w-4 mr-1" />
                  Enhanced
                </Button>
                <Button
                  variant={autoPlayEnabled ? "default" : "outline"}
                  size="sm"
                  onClick={() => setAutoPlayEnabled(!autoPlayEnabled)}
                  title={autoPlayEnabled ? "Disable auto-play" : "Enable auto-play"}
                  className="h-8 px-3"
                >
                  <Speaker className="h-4 w-4 mr-1" />
                  Auto-play
                </Button>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground hidden sm:inline">Voice:</span>
                  <Select value={selectedVoice} onValueChange={setSelectedVoice}>
                    <SelectTrigger className="w-40 h-8">
                      <SelectValue placeholder="Select voice" />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      {voices.map((voice) => (
                        <SelectItem key={voice.voiceURI} value={voice.voiceURI}>
                          {voice.name} ({voice.lang})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Model Settings Group */}
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground hidden sm:inline">Model:</span>
                <Select value={selectedModel} onValueChange={setSelectedModel}>
                  <SelectTrigger className="w-52 h-8">
                    <SelectValue placeholder="Select a model" />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {models.map((model) => (
                      <SelectItem key={model.name} value={model.name}>
                        {model.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Settings Button */}
              <Button
                variant="outline"
                size="icon"
                onClick={() => setIsEditorOpen(true)}
                title="Edit system prompt"
                className="h-8 w-8 shrink-0"
              >
                <Settings className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex-1 flex flex-col space-y-4">
          {/* Messages */}
          <div
            ref={messagesContainerRef}
            className="flex-1 overflow-y-auto space-y-4 p-4 border rounded-lg bg-muted relative"
          >
            {messages.length === 0 ? (
              <div className="text-center text-muted-foreground mt-8">
                <p>Start a conversation by typing a message below.</p>
              </div>
            ) : (
              messages.map((message, index) => (
                <div
                  key={index}
                  className={`flex ${
                    message.role === 'user' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  <div
                    className={`max-w-[80%] p-3 rounded-lg relative group ${
                      message.role === 'user'
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-card border'
                    }`}
                  >
                    {message.role === 'assistant' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="absolute top-1 left-1 h-6 w-6 p-0 opacity-0 group-hover:opacity-100 transition-opacity bg-background/50 hover:bg-background"
                        onClick={() => speakMessage(message.content, index)}
                        title={playingMessageId === index ? "Stop playback" : "Play message"}
                      >
                        {playingMessageId === index ? (
                          <Volume2 className="h-3 w-3 text-red-500" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="absolute top-1 right-1 h-6 w-6 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
                      onClick={() => copyToClipboard(message.content)}
                      title="Copy message"
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                    {message.role === 'assistant' ? (
                      <ReactMarkdown components={components}>{message.content}</ReactMarkdown>
                    ) : (
                      <p className="whitespace-pre-wrap">{message.content}</p>
                    )}
                  </div>
                </div>
              ))
            )}
            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-card border p-3 rounded-lg">
                  <p className="text-muted-foreground">Typing...</p>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
            {!isNearBottom && (
              <Button
                className="absolute bottom-4 right-4 rounded-full shadow-lg z-10"
                size="icon"
                onClick={scrollToBottomForced}
                title="Scroll to bottom"
              >
                <ChevronDown className="h-4 w-4" />
              </Button>
            )}
          </div>

          {/* Input Form */}
          <form onSubmit={sendMessage} className="flex space-x-2">
            <div className="flex-1">
              <textarea
                ref={inputRef}
                value={input}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                placeholder="Type your message here..."
                className="w-full p-3 border rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-ring"
                rows={inputRows}
                disabled={isLoading}
              />
              <div className="text-xs text-muted text-right mt-1">
                {input.trim().split(/\s+/).filter(w => w).length} words / {input.length} chars
              </div>
            </div>
            <Button
              type="submit"
              onClick={isLoading ? stopGeneration : undefined}
              disabled={!input.trim() && !isLoading}
              className="self-end"
            >
              {isLoading ? 'Stop' : 'Send'}
            </Button>
          </form>
        </CardContent>
      </Card>
      <SystemPromptManager
        isOpen={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        selectedPromptId={selectedPromptId}
        onPromptSelect={setSelectedPromptId}
      />
      <Dialog open={isHistoryOpen} onOpenChange={setIsHistoryOpen}>
        <DialogContent key={`sessions-${sessions.length}`}>
          <DialogHeader>
            <DialogTitle>Chat History</DialogTitle>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (confirm('Are you sure you want to clear all chat history? This action cannot be undone.')) {
                  localStorage.removeItem('chat-sessions')
                  setSessions([])
                  createNewSession()
                  setIsHistoryOpen(false)
                }
              }}
              className="self-end"
            >
              Clear All
            </Button>
          </DialogHeader>
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {sessions.length === 0 ? (
              <div className="text-center text-muted-foreground py-8">
                No saved chats
              </div>
            ) : (
              sessions.map(session => {
                const firstUserMessage = session.messages.find(m => m.role === 'user')?.content
                const preview = firstUserMessage ?
                  firstUserMessage.substring(0, 100) + (firstUserMessage.length > 100 ? '...' : '') :
                  'No messages yet'
                const isEditingTitle = editingSessionId === session.id

                return (
                  <div key={session.id} className="p-3 border rounded-lg hover:bg-accent/50 transition-colors">
                    <div className="flex items-start justify-between">
                      <div className="flex-1 min-w-0">
                        {isEditingTitle ? (
                          <div className="flex items-center gap-2 mb-2">
                            <input
                              type="text"
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') saveRenaming()
                                if (e.key === 'Escape') cancelRenaming()
                              }}
                              className="flex-1 px-2 py-1 text-sm border rounded focus:outline-none focus:ring-1 focus:ring-ring"
                              autoFocus
                            />
                            <Button size="sm" variant="outline" onClick={saveRenaming}>
                              ✓
                            </Button>
                            <Button size="sm" variant="outline" onClick={cancelRenaming}>
                              ✕
                            </Button>
                          </div>
                        ) : (
                          <p
                            className="font-medium truncate cursor-pointer hover:text-blue-600"
                            onClick={() => startRenaming(session.id, session.title)}
                            title="Click to rename"
                          >
                            {session.title}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground mb-1">
                          {new Date(session.updatedAt).toLocaleDateString()} • {session.messages.length} messages • {session.model}
                        </p>
                        {firstUserMessage && (
                          <p className="text-sm text-muted-foreground truncate">
                            {preview}
                          </p>
                        )}
                      </div>
                      <div className="flex space-x-1 ml-2">
                        <Button
                          variant={currentSessionId === session.id ? "default" : "outline"}
                          size="sm"
                          onClick={() => switchSession(session.id)}
                        >
                          {currentSessionId === session.id ? "Current" : "Load"}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          title="Rename"
                          onClick={() => startRenaming(session.id, session.title)}
                        >
                          ✏️
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            if (confirm('Are you sure you want to delete this chat?')) {
                              deleteSession(session.id)
                            }
                          }}
                          className="text-destructive hover:text-destructive"
                        >
                          ✕
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
