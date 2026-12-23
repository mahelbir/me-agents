import { markBridgeSelectionUsed, requestBridge, startBridge, takeBridgeSelection } from "../bridge/ide-selection-bridge-client.mjs";
import { BRIDGE_POLL_LIMIT_MS, bridgePollPathOf } from "../bridge/ide-selection-bridge-contract.mjs";
import { fileNameOf, ideSelectionContext, ideSelectionLabel } from "../bridge/ide-selection-text.mjs";

const PLUGIN_ID = "ide-selection";
const T3_TEXT_CHAT_TITLE = /^T3 Code generate[A-Z]/;

const objectSchemaOf = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const TEXT_SCHEMA = { type: "string" };
const SELECTION_USE_SCHEMA = objectSchemaOf({ chatId: TEXT_SCHEMA, selectionId: TEXT_SCHEMA });

const ideSelectionRpc = {
  id: PLUGIN_ID,
  methods: {
    follow: {
      input: objectSchemaOf({ ideCursor: TEXT_SCHEMA }),
      output: objectSchemaOf(
        {
          ideCursor: TEXT_SCHEMA,
          selection: { anyOf: [objectSchemaOf({ selectionId: TEXT_SCHEMA, label: TEXT_SCHEMA }), { type: "null" }] },
          usedChatIds: { type: "array", items: TEXT_SCHEMA },
        },
        ["ideCursor"],
      ),
    },
    dismiss: { input: SELECTION_USE_SCHEMA, output: objectSchemaOf({}) },
  },
  events: { selectionUsed: { schema: SELECTION_USE_SCHEMA } },
};

const selectionFileNameOf = ({ isEmpty, lineStart, lineEnd, filePath }) => {
  const fileName = fileNameOf(filePath);
  if (isEmpty) {
    return `Cursor in ${fileName}`;
  }
  return lineStart === lineEnd ? `Line ${lineStart} of ${fileName}` : `Lines ${lineStart}-${lineEnd} of ${fileName}`;
};

const selectionFileOf = (selection) => ({
  uri: `data:text/plain;base64,${Buffer.from(ideSelectionContext(selection)).toString("base64")}`,
  name: selectionFileNameOf(selection),
});

export default {
  id: PLUGIN_ID,
  async setup(opencode) {
    const sessionFolder = opencode.location.directory;
    let bridgeAddress = null;

    const followIde = async ({ ideCursor }, { signal: abortSignal }) => {
      bridgeAddress ??= await startBridge();
      const pollPath = bridgePollPathOf({ sessionFolder, ideCursor, isValidCheckSkipped: false });
      const ideUpdate = await requestBridge(bridgeAddress, pollPath, BRIDGE_POLL_LIMIT_MS, abortSignal).catch((bridgeError) => {
        bridgeAddress = abortSignal.aborted ? bridgeAddress : null;
        throw bridgeError;
      });
      if (ideUpdate?.selection === undefined) {
        return { ideCursor: ideUpdate?.ideCursor ?? ideCursor };
      }
      const { selection, usedChatIds } = ideUpdate;
      return {
        ideCursor: ideUpdate.ideCursor,
        selection: selection && { selectionId: selection.selectionId, label: ideSelectionLabel(selection) },
        usedChatIds,
      };
    };

    const announceSelectionUse = (selectionUse) => ideSelectionRegistration.events.emit("selectionUsed", selectionUse);

    const dismissSelection = async (selectionUse) => {
      await markBridgeSelectionUsed(selectionUse);
      await announceSelectionUse(selectionUse);
      return {};
    };

    const addSelection = async (promptEvent) => {
      const chat = await opencode.session.get({ sessionID: promptEvent.sessionID });
      const isPersonChat = !chat.parentID && !T3_TEXT_CHAT_TITLE.test(chat.title);
      const selection = isPersonChat ? await takeBridgeSelection({ sessionFolder, chatId: chat.id }) : null;
      if (!selection) {
        return;
      }
      const isDraftDismissed = selection.draftUsedAt !== null && chat.time.created >= selection.draftUsedAt;
      if (!isDraftDismissed) {
        promptEvent.prompt.files = [...(promptEvent.prompt.files ?? []), selectionFileOf(selection)];
      }
      await announceSelectionUse({ chatId: chat.id, selectionId: selection.selectionId });
    };

    const ideSelectionRegistration = await opencode.rpc.register(ideSelectionRpc, {
      follow: followIde,
      dismiss: dismissSelection,
    });
    await opencode.session.hook("prompt", (promptEvent) => addSelection(promptEvent).catch(() => {}));
  },
};
