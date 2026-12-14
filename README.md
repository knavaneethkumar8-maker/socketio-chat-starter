# Socket.IO Chat Starter

A learning project demonstrating:
- Direct messages and group chats using rooms
- Online presence (including multiple tabs)
- Typing indicators
- Message events and acknowledgements
- React + TypeScript + Vite frontend
- Node.js + Express + Socket.IO backend

## Requirements
- Node.js 20+
- npm

## Run the backend
```bash
cd backend
npm install
npm run dev
```
Backend: http://localhost:4000

## Run the frontend
Open another terminal:
```bash
cd frontend
npm install
npm run dev
```
Open the Vite URL (usually http://localhost:5173) in multiple browser tabs/windows.
Use a different username in each tab to test chat.

## Try it
1. Open two browser tabs.
2. Log in as `alice` in one and `bob` in the other.
3. From Alice, create a direct chat with `bob`.
4. Send messages in either direction.
5. Open another tab as `charlie`, create a group with `bob,charlie` from Alice's session (or create it from a user who is online).
6. Type in one tab and watch the other tab show the typing indicator.
7. Close one tab and observe presence. If a user has another tab open, they remain online.

## Important limitations
This is an educational demo, not production-ready:
- Usernames are identity only; there is no real authentication. Anyone can claim any username.
- Conversations and messages live in server memory and disappear when the backend restarts.
- No database, message history persistence, authorization system, rate limiting, input moderation, or horizontal scaling.
- For production, authenticate the socket handshake, authorize every conversation action, persist messages, validate payloads, and use a Socket.IO-compatible shared adapter (commonly Redis) when running multiple server instances.

## Event map

Client -> server:
- `conversation:create-dm`
- `conversation:create-group`
- `message:send`
- `typing:start`
- `typing:stop`

Server -> client:
- `session:ready`
- `conversation:new`
- `message:new`
- `presence:update`
- `typing:update`
- `server:error`

Most client-to-server actions use Socket.IO acknowledgements. Inspect `backend/src/index.js` and `frontend/src/App.tsx` while learning.
