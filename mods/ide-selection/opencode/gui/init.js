const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const RPC_ID = "ide-selection";
const DRAFT_CHAT_ID = "";
const FOLLOW_LIMIT_SECONDS = 290;
const FOLLOW_RETRY_MIN_SECONDS = 1;
const FOLLOW_RETRY_MAX_SECONDS = 60;
const DISMISS_ICON = "close";
const DISMISS_HELP = "Click to keep this out of your next message";

module.exports = plugin.defineWindow((ctx) => {
  const Composer = ctx.GetService("Composer");
  const Server = ctx.GetService("Server");
  const Sessions = ctx.GetService("Sessions");
  const selectionChanged = ctx.CreateSignal();
  const folderLinks = new Map();

  const isFolderShown = (folder) =>
    Server.IsLocal() && (Composer.Directory() === folder || Sessions.Open().some((session) => session.directory === folder));

  const markSelectionUsed = ({ chatId, selectionId }, isUsed = true) => {
    for (const folderLink of folderLinks.values()) {
      if (folderLink.selection?.selectionId === selectionId) {
        folderLink.usedChatIds[isUsed ? "add" : "delete"](chatId);
        selectionChanged.Fire();
      }
    }
  };

  const followFolder = async (folder, folderLink) => {
    let retryDelaySeconds = FOLLOW_RETRY_MIN_SECONDS;
    while (isFolderShown(folder)) {
      const { ideCursor } = folderLink;
      const followResponse = await Server.RpcAsync(RPC_ID, "follow", { ideCursor }, { directory: folder, timeout: FOLLOW_LIMIT_SECONDS });
      const ideUpdate = followResponse.ok ? followResponse.json.output : null;
      if (!ideUpdate) {
        await task.wait(retryDelaySeconds);
        retryDelaySeconds = Math.min(retryDelaySeconds * 2, FOLLOW_RETRY_MAX_SECONDS);
        continue;
      }
      retryDelaySeconds = FOLLOW_RETRY_MIN_SECONDS;
      folderLink.ideCursor = ideUpdate.ideCursor;
      if (ideUpdate.selection !== undefined) {
        folderLink.selection = ideUpdate.selection;
        folderLink.usedChatIds = new Set(ideUpdate.usedChatIds);
        selectionChanged.Fire();
      }
    }
  };

  const openFolderLink = (folder) => {
    const folderLink = { ideCursor: "", selection: null, usedChatIds: new Set() };
    folderLinks.set(folder, folderLink);
    task.spawn(() => followFolder(folder, folderLink).finally(() => folderLinks.delete(folder)));
    return folderLink;
  };

  const findSelection = (folder, chatId) => {
    const { selection, usedChatIds } = folderLinks.get(folder) ?? openFolderLink(folder);
    return selection && !usedChatIds.has(chatId) ? selection : null;
  };

  const dismissSelection = (folder, chatId) => {
    const selection = findSelection(folder, chatId);
    if (!selection) {
      return;
    }
    const selectionUse = { chatId, selectionId: selection.selectionId };
    markSelectionUsed(selectionUse);
    task.spawn(async () => {
      const dismissResponse = await Server.RpcAsync(RPC_ID, "dismiss", selectionUse, { directory: folder });
      if (!dismissResponse.ok) {
        markSelectionUsed(selectionUse, false);
      }
    });
  };

  Server.OnEvent(`rpc.${RPC_ID}.selectionUsed`).Connect((serverEvent) => markSelectionUsed(serverEvent.data));

  ctx.AddComposerPill({
    id: "selection",
    show: ({ directory, sessionId }) => {
      const selection = findSelection(directory, sessionId);
      return selection && { label: selection.label, icon: DISMISS_ICON, title: `${selection.label}. ${DISMISS_HELP}` };
    },
    run: ({ directory, sessionId }) => dismissSelection(directory, sessionId),
  });

  ctx.AddSlot({
    id: "draft-selection",
    at: "new-session.composer.after",
    render: (view, { directory }) => {
      const selection = findSelection(directory, DRAFT_CHAT_ID);
      return (
        selection &&
        ui.row({ w: "full", pt: 8 }, [
          ui.pill({
            key: "draft-selection",
            text: selection.label,
            icon: DISMISS_ICON,
            help: DISMISS_HELP,
            onPress: view.Handler(() => dismissSelection(directory, DRAFT_CHAT_ID)),
          }),
        ])
      );
    },
  });
});
