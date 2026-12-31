import { createContext } from "react";

/** True for a chat that is on screen but not being worked in, so its thread keeps its unread state. */
export const UnreadThreadContext = createContext(false);
