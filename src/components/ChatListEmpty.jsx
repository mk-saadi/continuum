import React from "react";
import { FiFolder, FiMessageSquare, FiSearch } from "react-icons/fi";
import "./chatListEmpty.css";

export default function ChatListEmpty({ searching = false, folder = false, compact = false }) {
  const Icon = searching ? FiSearch : folder ? FiFolder : FiMessageSquare;
  return <div className={`chat-list-empty${compact ? " chat-list-empty-compact" : ""}`}>
    <Icon aria-hidden="true" />
    <strong>{searching ? "No matching chats" : folder ? "No chats in this folder" : "No chats yet"}</strong>
    <p>{searching ? "Try a different search." : folder ? "Drag a chat here to organize it." : compact ? "Start a conversation to see it here." : "Start with a question above. Your conversations will appear here."}</p>
  </div>;
}
