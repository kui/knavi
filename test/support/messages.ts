import assert from "node:assert/strict";
import { partial } from "./fakes.js";

export interface Message {
  "@type": string;
  [member: string]: unknown;
}

export interface Reply {
  response?: unknown;
  error?: { message: string };
}

export type MessageListener = (
  message: Message,
  sender: chrome.runtime.MessageSender,
  sendResponse: (reply: Reply) => void,
) => boolean | void;

/** The listener of `router`, typed to take messages of any type. */
export function listenerOf(router: {
  buildListener(): unknown;
}): MessageListener {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- WHY: the real type accepts only well-formed messages of the router's channel.
  return router.buildListener() as MessageListener;
}

/** Sends one message to `listener` and returns its response. */
export function callListener(
  listener: MessageListener,
  type: string,
  payload: Record<string, unknown>,
  sender: { tab?: { id?: number }; frameId?: number },
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    listener(
      { "@type": type, ...payload },
      {
        ...sender,
        tab: sender.tab && partial<chrome.tabs.Tab>(sender.tab),
      },
      (reply) =>
        reply.error
          ? reject(new Error(reply.error.message))
          : resolve(reply.response),
    );
  });
}

/** The own members of an object that arrived untyped. */
export function membersOf(value: unknown): Record<string, unknown> {
  assert.ok(typeof value === "object" && value !== null);
  return { ...value };
}

export function sessionIdOf(value: unknown): number {
  const { sessionId } = membersOf(value);
  assert.ok(typeof sessionId === "number");
  return sessionId;
}
