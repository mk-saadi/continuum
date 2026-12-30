import React from 'react';
import LinkPopover from '../../components/chat/LinkPopover.jsx';
import Tooltip from '../../components/Tooltip.jsx';
import { classifyChatHref } from '../../lib/chatLinks.mjs';
import {createRoot} from 'react-dom/client';
import ChatMarkdown from '../../components/ChatMarkdown.jsx';
import AssistantAvatar from '../../components/AssistantAvatar.jsx';

// Keep the main chat's parser and sanitizer. Privileged navigation and media
// actions stay in the owning window, never in the companion preload.
const components = {
  a: ({children,href,title}) => classifyChatHref(href) === 'web'
    ? <LinkPopover href={href} title={title}>{children}</LinkPopover>
    : <Tooltip content={title || href}><span className="link">{children}</span></Tooltip>,
  img: ({alt}) => <span>{alt || 'Image'}</span>,
  video: () => <span>Video</span>,
};

export function mountReply(node, message) {
  const root = createRoot(node);
  const update = message => root.render(<>
    <div className="author">
      <AssistantAvatar settings={{showAvatars:message.avatar !== null,modelAvatars:{}}} sessionAvatarUrl={message.avatar}/>
      <div><strong>{message.name}</strong>
      </div>
    </div>
    <div className={message.streaming ? 'markdown live' : 'markdown'}><ChatMarkdown text={message.content} components={components} streaming={message.streaming}/></div>
  </>);
  update(message);
  return {update, dispose:()=>root.unmount()};
}
