import React from 'react';
import {createRoot} from 'react-dom/client';
import ChatMarkdown from '../../components/ChatMarkdown.jsx';
import AssistantAvatar from '../../components/AssistantAvatar.jsx';

// Keep the main chat's parser and sanitizer. Privileged navigation and media
// actions stay in the owning window, never in the companion preload.
const components = {
  a: ({children,href}) => <span className="link" title={href}>{children}</span>,
  img: ({alt}) => <span>{alt || 'Image'}</span>,
  video: () => <span>Video</span>,
};

export function mountReply(node, message) {
  const root = createRoot(node);
  root.render(<>
    <div className="author">
      <AssistantAvatar settings={{showAvatars:message.avatar !== null,modelAvatars:{}}} sessionAvatarUrl={message.avatar}/>
      <div><strong>{message.name}</strong>
      </div>
    </div>
    <div className="markdown"><ChatMarkdown text={message.content} components={components}/></div>
  </>);
  return () => root.unmount();
}
