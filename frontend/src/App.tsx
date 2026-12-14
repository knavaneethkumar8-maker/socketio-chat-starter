import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

type User = { userId: string; username: string };
type Message = {
  id: string; conversationId: string; senderId: string;
  senderUsername: string; text: string; createdAt: string;
};
type Conversation = {
  id: string; type: "dm" | "group"; name: string;
  members: User[]; messages: Message[];
};
type PresenceUser = User;
type TypingInfo = { conversationId: string; userId: string; username: string; isTyping: boolean };
type Ack = { ok: boolean; error?: string; conversation?: Conversation; message?: Message };
const SERVER_URL = "http://localhost:4000";

export default function App() {
  const [usernameInput, setUsernameInput] = useState("");
  const [username, setUsername] = useState("");
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState("");
  const [onlineUsers, setOnlineUsers] = useState<PresenceUser[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, string[]>>({});
  const [messageInput, setMessageInput] = useState("");
  const [dmUsername, setDmUsername] = useState("");
  const [groupName, setGroupName] = useState("");
  const [groupMembers, setGroupMembers] = useState("");
  const [notice, setNotice] = useState("");
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeConversation = conversations.find((c) => c.id === activeId) ?? null;

  const onlineIds = useMemo(() => new Set(onlineUsers.map((u) => u.userId)), [onlineUsers]);

  useEffect(() => {
    if (!socket) return;
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const onReady = (data: { user: User; conversations: Conversation[]; onlineUsers: PresenceUser[] }) => {
      setConversations(data.conversations);
      setOnlineUsers(data.onlineUsers);
    };
    const onPresence = (users: PresenceUser[]) => setOnlineUsers(users);
    const onConversation = (conversation: Conversation) => {
      setConversations((current) => current.some((c) => c.id === conversation.id)
        ? current : [...current, conversation]);
    };
    const onMessage = (message: Message) => {
      setConversations((current) => current.map((c) =>
        c.id === message.conversationId
          ? { ...c, messages: c.messages.some((m) => m.id === message.id) ? c.messages : [...c.messages, message] }
          : c
      ));
    };
    const onTyping = (info: TypingInfo) => {
      setTypingUsers((current) => {
        const names = new Set(current[info.conversationId] ?? []);
        if (info.isTyping) names.add(info.username); else names.delete(info.username);
        return { ...current, [info.conversationId]: [...names] };
      });
    };
    const onError = (message: string) => setNotice(message);

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("session:ready", onReady);
    socket.on("presence:update", onPresence);
    socket.on("conversation:new", onConversation);
    socket.on("message:new", onMessage);
    socket.on("typing:update", onTyping);
    socket.on("server:error", onError);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("session:ready", onReady);
      socket.off("presence:update", onPresence);
      socket.off("conversation:new", onConversation);
      socket.off("message:new", onMessage);
      socket.off("typing:update", onTyping);
      socket.off("server:error", onError);
    };
  }, [socket]);

  useEffect(() => () => {
    if (typingTimer.current) clearTimeout(typingTimer.current);
    socket?.disconnect();
  }, [socket]);

  function login(event: FormEvent) {
    event.preventDefault();
    const clean = usernameInput.trim();
    if (!/^[a-zA-Z0-9_]{2,24}$/.test(clean)) {
      setNotice("Use 2-24 letters, numbers or underscores.");
      return;
    }
    setNotice("");
    const newSocket = io(SERVER_URL, {
      autoConnect: false,
      auth: { username: clean },
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 500,
    });
    setUsername(clean);
    setSocket(newSocket);
    newSocket.connect();
  }

  function createDm(event: FormEvent) {
    event.preventDefault();
    if (!socket) return;
    socket.emit("conversation:create-dm", { username: dmUsername }, (response: Ack) => {
      if (!response.ok || !response.conversation) return setNotice(response.error ?? "Could not create DM.");
      setActiveId(response.conversation.id);
      setNotice("");
    });
  }

  function createGroup(event: FormEvent) {
    event.preventDefault();
    if (!socket) return;
    const usernames = groupMembers.split(",").map((s) => s.trim()).filter(Boolean);
    socket.emit("conversation:create-group", { name: groupName, usernames }, (response: Ack) => {
      if (!response.ok || !response.conversation) return setNotice(response.error ?? "Could not create group.");
      setActiveId(response.conversation.id);
      setGroupName("");
      setGroupMembers("");
      setNotice("");
    });
  }

  function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!socket || !activeId || !messageInput.trim()) return;
    const text = messageInput;
    socket.emit("message:send", { conversationId: activeId, text }, (response: Ack) => {
      if (!response.ok) setNotice(response.error ?? "Message failed.");
      else setNotice("");
    });
    setMessageInput("");
    stopTyping();
  }

  function startTyping() {
    if (!socket || !activeId) return;
    socket.emit("typing:start", { conversationId: activeId });
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(stopTyping, 1200);
  }

  function stopTyping() {
    if (typingTimer.current) clearTimeout(typingTimer.current);
    if (socket && activeId) socket.emit("typing:stop", { conversationId: activeId });
  }

  function titleFor(conversation: Conversation) {
    if (conversation.type === "group") return conversation.name;
    const other = conversation.members.find((m) => m.userId !== username.toLowerCase());
    return other?.username ?? conversation.name;
  }

  if (!socket) {
    return <main className="login-screen">
      <form className="login-card" onSubmit={login}>
        <div className="logo">S</div>
        <h1>Socket.IO Chat Lab</h1>
        <p>Open this app in multiple tabs and connect as different users.</p>
        <label htmlFor="username">Choose a username</label>
        <input id="username" value={usernameInput} onChange={(e) => setUsernameInput(e.target.value)} placeholder="e.g. alice" autoComplete="off" />
        <button className="primary">Connect</button>
        {notice && <p className="notice">{notice}</p>}
        <small>Demo only: usernames are not authenticated.</small>
      </form>
    </main>;
  }

  return <main className="app-shell">
    <aside className="sidebar">
      <header className="side-header">
        <div><div className="eyebrow">SOCKET.IO LEARNING PROJECT</div><h1>Messages</h1></div>
        <span className={`connection ${connected ? "online" : ""}`}>{connected ? "Connected" : "Reconnecting…"}</span>
      </header>
      <div className="me-row"><span className="avatar">{username[0]?.toUpperCase()}</span><div><b>{username}</b><small>You</small></div><button className="text-button" onClick={() => { socket.disconnect(); setSocket(null); setConversations([]); setActiveId(""); }}>Log out</button></div>
      <section className="create-section">
        <h2>Start a direct message</h2>
        <form onSubmit={createDm} className="inline-form">
          <input value={dmUsername} onChange={(e) => setDmUsername(e.target.value)} placeholder="Online username" />
          <button className="primary compact">Create</button>
        </form>
        <h2>Create a group</h2>
        <form onSubmit={createGroup} className="stack-form">
          <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Group name" />
          <input value={groupMembers} onChange={(e) => setGroupMembers(e.target.value)} placeholder="Members: bob, charlie" />
          <button className="secondary">Create group</button>
        </form>
        <small>All invited users must be online in this demo.</small>
      </section>
      <section className="conversation-section">
        <h2>Conversations <span>{conversations.length}</span></h2>
        {conversations.map((conversation) => {
          const otherIds = conversation.members.filter((m) => m.userId !== username.toLowerCase()).map((m) => m.userId);


          const isOnline = otherIds.some((id) => onlineIds.has(id));
          
          const last = conversation.messages.at(-1);

          return <button key={conversation.id} className={`conversation-item ${activeId === conversation.id ? "selected" : ""}`} onClick={() => setActiveId(conversation.id)}>
            <span className="avatar">{titleFor(conversation)[0]?.toUpperCase() ?? "?"}</span>
            <span className="conversation-copy"><b>{titleFor(conversation)}</b><small>{last ? last.text : conversation.type === "group" ? `${conversation.members.length} members` : "No messages yet"}</small></span>
            {conversation.type === "dm" && <span className={`presence-dot ${isOnline ? "on" : ""}`} />}
            {conversation.type === "group" && <span className="group-tag">GROUP</span>}
          </button>;
        })}
        {conversations.length === 0 && <p className="empty-hint">Create a DM with another connected user to get started.</p>}
      </section>
      <section className="online-section">
        <h2>Online now <span>{onlineUsers.length}</span></h2>
        <div className="online-list">{onlineUsers.map((user) => <span key={user.userId}><i />{user.username}</span>)}</div>
      </section>
    </aside>

    <section className="chat-panel">
      {activeConversation ? <>
        <header className="chat-header">
          <span className="avatar">{titleFor(activeConversation)[0]?.toUpperCase() ?? "?"}</span>
          <div><h2>{titleFor(activeConversation)}</h2><small>{activeConversation.type === "group" ? activeConversation.members.map((m) => m.username).join(", ") : (onlineIds.has(activeConversation.members.find((m) => m.userId !== username.toLowerCase())?.userId ?? "") ? "Online" : "Offline")}</small></div>
        </header>
        <div className="messages">
          {activeConversation.messages.map((message) => {
            const mine = message.senderId === username.toLowerCase();
            return <div key={message.id} className={`message-row ${mine ? "mine" : ""}`}>
              <div className="message-bubble">
                {!mine && <b className="sender">{message.senderUsername}</b>}
                <p>{message.text}</p>
                <time>{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
              </div>
            </div>;
          })}
          {activeConversation.messages.length === 0 && <div className="empty-chat">No messages yet. Say hello 👋</div>}
        </div>
        <div className="typing-line">{(typingUsers[activeId] ?? []).length > 0 ? `${typingUsers[activeId].join(", ")} ${typingUsers[activeId].length === 1 ? "is" : "are"} typing…` : " "}</div>
        <form className="composer" onSubmit={sendMessage}>
          <input value={messageInput} onChange={(e) => { setMessageInput(e.target.value); startTyping(); }} onBlur={stopTyping} placeholder="Write a message…" />
          <button className="primary" disabled={!messageInput.trim()}>Send</button>
        </form>
      </> : <div className="welcome"><div className="welcome-icon">✉</div><h2>Your conversations</h2><p>Select a conversation or create a new one.</p></div>}
      {notice && <div className="toast" role="status">{notice}<button onClick={() => setNotice("")}>×</button></div>}
    </section>
  </main>;
}
