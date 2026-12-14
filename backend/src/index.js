const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");

const app = express();
app.use(cors({ origin: "http://localhost:5173" }));
app.use(express.json());

app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "Socket.IO chat demo" });
});

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "http://localhost:5174",
    methods: ["GET", "POST"],
  },
});

// userId -> { username, socketIds: Set<string> }
const onlineUsers = new Map();
// socketId -> userId
const socketUsers = new Map();
// conversationId -> { id, type, name, members: string[], messages: [] }
const conversations = new Map();
const directConversationIds = new Map();

const makeUserId = (username) => username.trim().toLowerCase();
const makeRoomId = (id) => `conversation:${id}`;

function publicConversation(conversation, viewerId) {
  return {
    id: conversation.id,
    type: conversation.type,
    name: conversation.type === "group"
      ? conversation.name
      : conversation.members.find((memberId) => memberId !== viewerId),
    members: conversation.members.map((id) => ({
      userId: id,
      username: onlineUsers.get(id)?.username || id,
    })),
    messages: conversation.messages,
  };
}

function conversationsFor(userId) {
  return [...conversations.values()]
    .filter((conversation) => conversation.members.includes(userId))
    .map((conversation) => publicConversation(conversation, userId));
}

function presenceSnapshot() {
  return [...onlineUsers.entries()].map(([userId, user]) => ({
    userId,
    username: user.username,
  }));
}

function emitPresence() {
  io.emit("presence:update", presenceSnapshot());
}

function addSocketToUser(userId, username, socket) {
  let user = onlineUsers.get(userId);
  if (!user) {
    user = { username, socketIds: new Set() };
    onlineUsers.set(userId, user);
  }
  user.socketIds.add(socket.id);
  socketUsers.set(socket.id, userId);
  socket.join(userId); // A private per-user room, shared by all their tabs/devices.
}

function removeSocketFromUser(socket) {
  const userId = socketUsers.get(socket.id);
  if (!userId) return;

  socketUsers.delete(socket.id);
  const user = onlineUsers.get(userId);
  if (!user) return;

  user.socketIds.delete(socket.id);
  if (user.socketIds.size === 0) {
    onlineUsers.delete(userId);
  }
}

function acknowledge(callback, payload) {
  if (typeof callback === "function") callback(payload);
}

function fail(callback, message) {
  acknowledge(callback, { ok: false, error: message });
}

function getConversationForMember(conversationId, userId) {
  const conversation = conversations.get(conversationId);
  if (!conversation || !conversation.members.includes(userId)) return null;
  return conversation;
}

io.on("connection", (socket) => {
  // DEMO ONLY: username is not authentication and can be impersonated.
  const rawUsername = socket.handshake.auth?.username;
  if (typeof rawUsername !== "string" || !/^[a-zA-Z0-9_]{2,24}$/.test(rawUsername)) {
    socket.disconnect(true);
    return;
  }

  const username = rawUsername.trim();
  const userId = makeUserId(username);
  addSocketToUser(userId, username, socket);

  // Every new tab/device must join the user's existing conversation rooms.
  for (const conversation of conversations.values()) {
    if (conversation.members.includes(userId)) {
      socket.join(makeRoomId(conversation.id));
    }
  }

  socket.emit("session:ready", {
    user: { userId, username },
    conversations: conversationsFor(userId),
    onlineUsers: presenceSnapshot(),
  });
  emitPresence();

  socket.on("conversation:create-dm", ({ username: targetUsername } = {}, callback) => {

    if (typeof targetUsername !== "string") return fail(callback, "Enter a username.");

    const targetId = makeUserId(targetUsername);

    if (!/^[a-zA-Z0-9_]{2,24}$/.test(targetUsername.trim())) {
      return fail(callback, "Usernames must be 2-24 letters, numbers or underscores.");
    }

    if (targetId === userId) return fail(callback, "You cannot start a DM with yourself.");
    if (!onlineUsers.has(targetId)) return fail(callback, "That user is not online. Ask them to connect first.");

    const key = [userId, targetId].sort().join(":");
    let conversationId = directConversationIds.get(key);
    let conversation = conversationId ? conversations.get(conversationId) : null;

    if (!conversation) {
      conversationId = `dm_${key}`;
      conversation = {
        id: conversationId,
        type: "dm",
        name: "",
        members: [userId, targetId],
        messages: [],
      };
      conversations.set(conversationId, conversation);
      directConversationIds.set(key, conversationId);
    }

    for (const memberId of conversation.members) {
      io.to(memberId).emit("conversation:new", publicConversation(conversation, memberId));
      io.in(memberId).socketsJoin(makeRoomId(conversationId));
    }
    acknowledge(callback, { ok: true, conversation: publicConversation(conversation, userId) });
  });

  socket.on("conversation:create-group", ({ name, usernames } = {}, callback) => {
    if (typeof name !== "string" || !name.trim()) return fail(callback, "Enter a group name.");
    if (!Array.isArray(usernames)) return fail(callback, "Provide group member usernames.");

    const memberIds = [...new Set([userId, ...usernames
      .filter((value) => typeof value === "string")
      .map(makeUserId)])];

    if (memberIds.length < 2) return fail(callback, "A group needs at least two members.");
    if (memberIds.length > 20) return fail(callback, "This demo supports up to 20 group members.");
    const missing = memberIds.filter((id) => !onlineUsers.has(id));
    if (missing.length) return fail(callback, `These users are not online: ${missing.join(", ")}`);

    const conversationId = `group_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const conversation = {
      id: conversationId,
      type: "group",
      name: name.trim().slice(0, 40),
      members: memberIds,
      messages: [],
    };
    conversations.set(conversationId, conversation);

    for (const memberId of memberIds) {
      io.to(memberId).emit("conversation:new", publicConversation(conversation, memberId));
      io.in(memberId).socketsJoin(makeRoomId(conversationId));
    }
    acknowledge(callback, { ok: true, conversation: publicConversation(conversation, userId) });
  });

  socket.on("message:send", ({ conversationId, text } = {}, callback) => {
    if (typeof text !== "string" || !text.trim()) return fail(callback, "Message cannot be empty.");
    if (text.length > 2000) return fail(callback, "Message is too long (maximum 2000 characters).");

    const conversation = getConversationForMember(conversationId, userId);
    if (!conversation) return fail(callback, "Conversation not found or access denied.");

    const message = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      conversationId,
      senderId: userId,
      senderUsername: username,
      text: text.trim(),
      createdAt: new Date().toISOString(),
    };
    conversation.messages.push(message);

    io.to(makeRoomId(conversationId)).emit("message:new", message);
    acknowledge(callback, { ok: true, message });
  });

  socket.on("typing:start", ({ conversationId } = {}) => {
    if (!getConversationForMember(conversationId, userId)) return;
    socket.to(makeRoomId(conversationId)).emit("typing:update", {
      conversationId, userId, username, isTyping: true,
    });
  });

  socket.on("typing:stop", ({ conversationId } = {}) => {
    if (!getConversationForMember(conversationId, userId)) return;
    socket.to(makeRoomId(conversationId)).emit("typing:update", {
      conversationId, userId, username, isTyping: false,
    });
  });

  socket.on("disconnect", () => {
    removeSocketFromUser(socket);
    emitPresence();
  });
});

const PORT = process.env.PORT || 4000;
httpServer.listen(PORT, () => {
  console.log(`HTTP + Socket.IO server listening on http://localhost:${PORT}`);
});
