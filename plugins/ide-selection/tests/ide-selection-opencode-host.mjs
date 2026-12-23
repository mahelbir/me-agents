import ideSelectionPlugin from "ide-selection/server";

const [, , sessionFolder] = process.argv;
const openChats = new Map();
const emittedEvents = [];
const followAborts = new Set();
let promptHook;
let rpcHandlers;

const loadPlugin = () =>
  ideSelectionPlugin.setup({
    location: { directory: sessionFolder },
    session: {
      get: async ({ sessionID }) => openChats.get(sessionID),
      hook: async (hookName, hook) => {
        promptHook = hookName === "prompt" ? hook : promptHook;
      },
    },
    rpc: {
      register: async (_rpcDefinition, handlers) => {
        rpcHandlers = handlers;
        return { events: { emit: async (eventName, eventData) => emittedEvents.push({ eventName, eventData }) } };
      },
    },
  });

await loadPlugin();

const hostActions = {
  reloadPlugin: loadPlugin,
  prompt: async ({ chat, files }) => {
    openChats.set(chat.id, chat);
    const promptEvent = { sessionID: chat.id, messageID: "message-1", prompt: { text: "explain this", files }, delivery: "steer" };
    await promptHook(promptEvent);
    return { prompt: promptEvent.prompt, emittedEvents: emittedEvents.splice(0) };
  },
  follow: async (followInput) => {
    const followAbort = new AbortController();
    followAborts.add(followAbort);
    try {
      return await rpcHandlers.follow(followInput, { signal: followAbort.signal });
    } finally {
      followAborts.delete(followAbort);
    }
  },
  abortFollows: async () => followAborts.forEach((followAbort) => followAbort.abort()),
  dismiss: async (selectionUse) => {
    await rpcHandlers.dismiss(selectionUse, { signal: new AbortController().signal });
    return { emittedEvents: emittedEvents.splice(0) };
  },
};

process.on("message", async ({ requestId, actionName, actionInput }) => {
  const actionResult = await hostActions[actionName](actionInput).then(
    (actionOutput) => ({ actionOutput }),
    (actionError) => ({ actionError: actionError.name }),
  );
  process.send({ requestId, ...actionResult });
});
process.on("disconnect", () => process.exit(0));
process.send({ isReady: true });
