import React from 'react';
import NewChatMascot from '../mascot/NewChatMascot';

export default function ChatWelcome({ workspace = false }) {
    return <div className="casual-empty-greeting">
        <NewChatMascot />
        <h1>{workspace ? 'What would you like to work on?' : 'What’s on your mind?'}</h1>
        <p>{workspace ? 'Ask about your files, plan a change, or start a task.' : 'Ask a question, explore an idea, or attach something.'}</p>
    </div>;
}
