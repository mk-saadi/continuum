import { createContext } from 'react';
// Only compact metadata crosses this context. Preview pixels stay local to the card.
export const BrowserContext = createContext(null);
