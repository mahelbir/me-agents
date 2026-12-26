// Token Weather Usage: one line above the prompt.
//   Terminal, blocks split by a thin rule:
//   5h ━━╍╍── 37% · 2h22 │ 7d ━━━╍── 60% · 2d23h │ ☁ 440k ▃▄▂▇▆ ▲ +8.4k │ cache 52 min │ 68 tok/s │ ≈ $4.32 (+$0.84 · +2% 5h) │ 2 agents
//   Desktop app: the same blocks as tinted, outlined pills; the cost pill keeps the total (the last
//   prompt in its card) and the agents pill stays, its card splitting the cost by model and effort.
//
// Weather, context and recent turns: adapted from the Token Weather example,
//   Copyright 2026 Anthropic PBC, SPDX-License-Identifier: Apache-2.0 (claude-code-playground).
// 5-hour and 7-day limits: written for this mod after HolyGrail's usage-meter
//   (https://github.com/HolyGrail/claude-mods/tree/main/plugins/usage-meter), without copying its code.
// Prompt cache: written for this mod after Daniel San's prompt-cache-control
//   (https://github.com/davila7/claude-code-templates, MIT), without copying its code.
// Agents card, its tool lines and last batch: adapted from Anji Xu's agentpane
//   (https://github.com/xuanji86/claude-agentpane, MIT): latestBatch, batchReceipt, toolParts.
// Modified by Mahmuthan Elbir, 2026: limits first, CodexBar limits off Anthropic's API, promptCacheTtl; see NOTICE.
//
// The engine reads on(...) and $.noun.method(...) from the source: they stay spelled out,
// and the functions that take $ live at the top level.

// ---------- Language ----------

// Labels in English, French or Russian. "auto" follows LC_ALL, LC_MESSAGES or LANG, then the runtime's
// locale; English unless one of them starts with "fr" or "ru". The desktop app often sets none of
// them, so the language option (/config) is the sure way to pick.
// French "de" before a name: "d'Opus", "de Fable" (h aspirated, as in "de Haiku").
const deFr = (name) => (/^[aeiouyàâéèêëîïôöùûü]/i.test(String(name)) ? `d'${name}` : `de ${name}`);

const TEXT = {
  en: {
    weather: { clear: "Clear", cloudy: "Cloudy", showers: "Showers", storm: "Storm", compact: "Compact soon" },
    percent: (n) => `${n}%`,
    labels: { five_hour: "5h", seven_day: "7d", spend_limit: "$" },
    day: "d",
    hour: "h",
    minute: "min",
    second: "s",
    contextAlt: (word, percent, window) => `${word} · ${percent} of ${window}`,
    turnsAlt: (n) => `Tokens added by the last ${n} prompts`,
    gaugeAlt: (label, value) => `${label}: ${value} used`,
    cache: "cache",
    expired: "expired",
    compacted: "compacted",
    missed: "missed",
    causes: { model: "model changed", lapsed: "lapsed", prefix: "start changed" },
    underMinute: "< 1 min",
    cost: (usd) => (usd >= 100 ? `≈ $${Math.round(usd)}` : `≈ $${usd.toFixed(2)}`),
    costWhole: (usd) => (usd < COST_MIN ? "$0" : usd < 0.5 ? "< $1" : `≈ $${Math.round(usd)}`),
    waiting: {
      reading: "Appears with the next reading.",
      response: "Appears with the next response.",
      speed: (tokens) => `Appears with the next response of ${tokens} tokens or more.`,
    },
    resetsAt: (time, left) => `Resets: ${time} (in ${left})`,
    locale: "en-US",
    balanceLeft: (value) => `${value} left`,
    weekdays: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    dayParts: ["night", "morning", "afternoon", "evening"],
    dayPartsShort: ["night", "am", "pm", "eve"],
    dayPart: (day, part) => `${day} ${part}`,
    night: (day) => `${day} night`,
    date: (day, d, m) => `${day} ${d}/${m}`,
    runOut: (when) => `⚠ out ${when}`,
    runOutShort: (when) => `⚠ ${when}`,
    runOutTip: (when) => `This week's speed: 100% used by ${when}.`,
    recentOut: (over, when) => `Last ${over} speed: 100% used by ${when}.`,
    recentLasts: (over) => `Last ${over} speed: enough until the reset.`,
    lastPrompt: (usd) => `+$${usd.toFixed(2)}`,
    lastPrompt5h: (points) => `+${decimal(points)}% 5h`,
    share: (x) => `${decimal(x)}%`,
    weekEnd: (pct, day) => `→ ${pct} ${day}`,
    weekEndTip: (pct) => `This week's speed: ${pct} used at the reset.`,
    perDay: "a day",
    workWeek: "Speed counts workdays only (Mon–Fri).",
    perDayShort: (pct) => `${pct}/day`,
    dayTips: {
      budget: (left, pct) => `${left} left. Use ${pct} a day or less.`,
      today: (pct) => `Today: +${pct}.`,
    },
    toRewrite: (tokens) => `${tokens} to rewrite`,
    newThread: "new thread",
    // $2.32, $182 from 100 dollars, < $0.01 under a cent.
    money: (usd) => (usd < 0.01 ? "< $0.01" : `$${amount(usd)}`),
    atStake: (what) => `${what} at stake`,
    // The cache's tooltip in the app, one line per item.
    tips: {
      warm: (time, oneHour, basis) => `Cache warm until ${time} (${oneHour ? "1-hour" : "5-minute"} lifetime, ${basis}).`,
      basis: { configured: "set in settings", observed: "observed", assumed: "assumed" },
      lastRead: (share, tokens) => `Last message: ${share} read from the cache (${tokens}).`,
      costs: (read, rewrite) => `Reading the context: ${read} a message. If it expires: ${rewrite} to write it again.`,
      saved: (usd) => `This thread: ${usd} saved by the cache.`,
      soon: (time, tokens, costs) =>
        `The cache expires at ${time}. Send your next message before then, or it writes ${tokens} tokens again${costs ? ` (${costs.rewrite} instead of ${costs.read})` : ""}.`,
      expired: (tokens, cost) => `The next message writes the whole context (${tokens}) again at full price${cost ? `, ${cost}` : ""}.`,
      moved: (from, to, tokens, cost, until) =>
        `Model changed (${from} → ${to}): the cache does not follow. The next message writes the whole context (${tokens}) again at ${to}'s price${cost ? `, ${cost}` : ""}. Back on ${from} before ${until}, its cache still serves.`,
      compact: "/compact before going on: the context written again will be smaller.",
      newThread: "A new thread avoids this rewrite; a compaction would read it all again.",
      missed: (share, cause, tokens, surcharge) =>
        `This message read only ${share} from the cache (${cause}): it wrote ${tokens} tokens again${surcharge ? `, ${surcharge} more than a message served by the cache` : ""}.`,
      compacted: "Compacted: the next message writes a new, smaller cache.",
    },
    speed: (rate) => `${rate} tok/s`,
    speedTips: {
      wait: (seconds) => `Last response: first token after ${seconds} s`,
      average: (rate) => `Last prompt: ${rate} on average`,
    },
    agents: (n) => (n === 1 ? "1 agent" : `${n} agents`),
    agentsRunning: (running, n) => `${running} running · ${n}`,
    // The cost pill's card in the app.
    costTips: {
      total: (usd) => `Thread cost ${usd}`,
      plan: "At API prices: a subscription is not billed per token, this counts toward its limits.",
      api: "At API list prices.",
      last: (what) => `Last prompt: ${what}`,
    },
    // The agents pill's card: who spent what, by model and effort.
    team: {
      title: (n, running) => `Agents in this thread: ${n}${running ? ` (${running} running)` : ""}`,
      line: (label, usd, share) => `${label}: ${usd}${share ? ` · ${share}` : ""}`,
      main: (model) => `${model} · main thread`,
      group: (model, n) => `${model} · ${n === 1 ? "1 agent" : `${n} agents`}`,
      detail: (efforts, tokens) => `  ${efforts ? `effort ${efforts} · ` : ""}${tokens} tokens`,
      efforts: { low: "low", medium: "medium", high: "high", xhigh: "extra high", max: "max" },
      none: "No subagent in this thread yet.",
      running: (model, description, time) => `Running: ${model} · “${description}” · ${time}`,
      saved: (usd, model) => `Delegating: ${usd} saved compared with ${model}.`,
      doing: (tool, n) => `  ↳ ${tool} · ${n === 1 ? "1 call" : `${n} calls`}`,
      batch: (n, wall, usd) => `Last batch: ${n} agents in ${wall}${usd ? ` · ${usd}` : ""}`,
      batchHow: (together, calls) => [together ? `${together.toFixed(1)}× in parallel` : "", calls ? `${calls} ${calls === 1 ? "tool call" : "tool calls"}` : ""].filter(Boolean).join(" · "),
    },
    icons: { five_hour: "5-hour limit", seven_day: "7-day limit", spend_limit: "Spend limit", reset: "Resets in", context: "Context", cache: "Prompt cache", speed: "Output speed", cost: "Session cost", lastPrompt: "Last prompt", agents: "Agents", day: "Daily budget", weekEnd: "End of the week at this pace", balance: "Balance" },
    go: {
      quote: (g) => `“${g}”`,
      message: (list) => `You have my approval for all the GOs: ${list.join(", ")}`,
      click: "Click OK: approve them all",
      alt: "All the GOs",
    },
  },
  fr: {
    weather: { clear: "Clair", cloudy: "Nuageux", showers: "Averses", storm: "Orage", compact: "Compacter bientôt" },
    percent: (n) => `${n} %`,
    labels: { five_hour: "5h", seven_day: "7j", spend_limit: "$" },
    day: "j",
    hour: "h",
    minute: "min",
    second: "s",
    contextAlt: (word, percent, window) => `${word} · ${percent} de ${window}`,
    turnsAlt: (n) => `Tokens ajoutés par les ${n} derniers prompts`,
    gaugeAlt: (label, value) => `${label} : ${value} consommés`,
    cache: "cache",
    expired: "expiré",
    compacted: "compacté",
    missed: "raté",
    causes: { model: "modèle changé", lapsed: "délai dépassé", prefix: "début modifié" },
    underMinute: "< 1 min",
    cost: (usd) => (usd >= 100 ? `≈ ${Math.round(usd)} $` : `≈ ${usd.toFixed(2).replace(".", ",")} $`),
    costWhole: (usd) => (usd < COST_MIN ? "0 $" : usd < 0.5 ? "< 1 $" : `≈ ${Math.round(usd)} $`),
    waiting: {
      reading: "S’affiche au prochain relevé.",
      response: "S’affiche à la prochaine réponse.",
      speed: (tokens) => `S’affiche à la prochaine réponse d’au moins ${tokens} tokens.`,
    },
    resetsAt: (time, left) => `Remise à zéro : ${time} (dans ${left})`,
    locale: "fr-FR",
    balanceLeft: (value) => `${value} restants`,
    weekdays: ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."],
    dayParts: ["nuit", "matin", "après-midi", "soir"],
    dayPartsShort: ["nuit", "matin", "ap.-m.", "soir"],
    dayPart: (day, part) => `${day} ${part}`,
    night: (day, next) => `nuit de ${day} à ${next}`,
    date: (day, d, m) => `${day} ${d}/${m}`,
    runOut: (when) => `⚠ à court ${when}`,
    runOutShort: (when) => `⚠ ${when}`,
    runOutTip: (when) => `Rythme de la semaine : 100 % le ${when}.`,
    recentOut: (over, when) => `Rythme des dernières ${over} : 100 % le ${when}.`,
    recentLasts: (over) => `Rythme des dernières ${over} : assez jusqu’à la remise à zéro.`,
    lastPrompt: (usd) => `+${usd.toFixed(2).replace(".", ",")} $`,
    lastPrompt5h: (points) => `+${decimal(points).replace(".", ",")} % 5h`,
    share: (x) => `${decimal(x).replace(".", ",")} %`,
    weekEnd: (pct, day) => `→ ${pct} ${day}`,
    weekEndTip: (pct) => `Rythme de la semaine : ${pct} à la remise à zéro.`,
    perDay: "par jour",
    workWeek: "Rythme compté sur les jours ouvrés (lun.–ven.).",
    perDayShort: (pct) => `${pct}/jour`,
    dayTips: {
      budget: (left, pct) => `${left} restants. Utilisez ${pct} par jour au plus.`,
      today: (pct) => `Aujourd'hui : +${pct}.`,
    },
    toRewrite: (tokens) => `${tokens} à réécrire`,
    newThread: "nouveau fil",
    money: (usd) => (usd < 0.01 ? "< 0,01 $" : `${amount(usd).replace(".", ",")} $`),
    atStake: (what) => `${what} en jeu`,
    tips: {
      warm: (time, oneHour, basis) => `Cache chaud jusqu'à ${time} (durée ${oneHour ? "1 h" : "5 min"} ${basis}).`,
      basis: { configured: "réglée dans les paramètres", observed: "constatée", assumed: "supposée" },
      lastRead: (share, tokens) => `Dernier message : ${share} lu depuis le cache (${tokens}).`,
      costs: (read, rewrite) => `Relire le contexte : ${read} par message. S'il expire : ${rewrite} pour le réécrire.`,
      saved: (usd) => `Ce fil : ${usd} économisés grâce au cache.`,
      soon: (time, tokens, costs) =>
        `Le cache expire à ${time}. Envoie ton prochain message avant, sinon il réécrira ${tokens} tokens${costs ? ` (${costs.rewrite} au lieu de ${costs.read})` : ""}.`,
      expired: (tokens, cost) => `Le prochain message réécrira tout le contexte (${tokens}) au prix fort${cost ? `, ${cost}` : ""}.`,
      moved: (from, to, tokens, cost, until) =>
        `Modèle changé (${from} → ${to}) : le cache ne suit pas. Le prochain message réécrira tout le contexte (${tokens}) au prix ${deFr(to)}${cost ? `, ${cost}` : ""}. En revenant à ${from} avant ${until}, son cache sert encore.`,
      compact: "/compact avant de reprendre : le contexte réécrit sera plus petit.",
      newThread: "Un nouveau fil évite cette réécriture ; une compaction relirait tout.",
      missed: (share, cause, tokens, surcharge) =>
        `Ce message n'a lu que ${share} depuis le cache (${cause}) : il a réécrit ${tokens} tokens${surcharge ? `, ${surcharge} de plus qu'un message servi par le cache` : ""}.`,
      compacted: "Compacté : le prochain message écrira un cache neuf, plus petit.",
    },
    speed: (rate) => `${rate} tok/s`,
    speedTips: {
      wait: (seconds) => `Dernière réponse : premier token après ${seconds.replace(".", ",")} s`,
      average: (rate) => `Dernier message : ${rate} en moyenne`,
    },
    agents: (n) => (n === 1 ? "1 agent" : `${n} agents`),
    agentsRunning: (running, n) => `${running} en cours · ${n}`,
    costTips: {
      total: (usd) => `Coût du fil ${usd}`,
      plan: "Au prix de l'API : un abonnement n'est pas facturé au token, cela compte dans ses limites.",
      api: "Au prix catalogue de l'API.",
      last: (what) => `Dernier message : ${what}`,
    },
    team: {
      title: (n, running) => `Agents du fil : ${n}${running ? ` (${running} en cours)` : ""}`,
      line: (label, usd, share) => `${label} : ${usd}${share ? ` · ${share}` : ""}`,
      main: (model) => `${model} · fil principal`,
      group: (model, n) => `${model} · ${n === 1 ? "1 agent" : `${n} agents`}`,
      detail: (efforts, tokens) => `  ${efforts ? `effort ${efforts} · ` : ""}${tokens} tokens`,
      efforts: { low: "bas", medium: "moyen", high: "élevé", xhigh: "très élevé", max: "max" },
      none: "Aucun sous-agent dans ce fil.",
      running: (model, description, time) => `En cours : ${model} · « ${description} » · ${time}`,
      saved: (usd, model) => `Délégation : ${usd} économisés par rapport à ${model}.`,
      doing: (tool, n) => `  ↳ ${tool} · ${n === 1 ? "1 appel" : `${n} appels`}`,
      batch: (n, wall, usd) => `Dernier lot : ${n} agents en ${wall}${usd ? ` · ${usd}` : ""}`,
      batchHow: (together, calls) => [together ? `${together.toFixed(1).replace(".", ",")}× en parallèle` : "", calls ? `${calls} ${calls === 1 ? "appel d'outil" : "appels d'outils"}` : ""].filter(Boolean).join(" · "),
    },
    icons: { five_hour: "Limite 5 h", seven_day: "Limite 7 jours", spend_limit: "Plafond de dépense", reset: "Remise à zéro dans", context: "Contexte", cache: "Cache de prompt", speed: "Vitesse de sortie", cost: "Coût du fil", lastPrompt: "Dernier prompt", agents: "Agents", day: "Budget par jour", weekEnd: "Fin de semaine à ce rythme", balance: "Solde" },
    go: {
      quote: (g) => `« ${g} »`,
      message: (list) => `Tu as mon autorisation pour tous les GO : ${list.join(", ")}`,
      click: "Clic sur OK : tous les donner",
      alt: "Tous les GO",
    },
  },
  ru: {
    weather: { clear: "Ясно", cloudy: "Облачно", showers: "Ливни", storm: "Гроза", compact: "Скоро сжатие" },
    percent: (n) => `${n}%`,
    labels: { five_hour: "5ч", seven_day: "7д", spend_limit: "$" },
    day: "д",
    hour: "ч",
    minute: "мин",
    second: "с",
    contextAlt: (word, percent, window) => `${word} · ${percent} из ${window}`,
    turnsAlt: (n) => `Токены, добавленные последними промптами: ${n}`,
    gaugeAlt: (label, value) => `${label}: израсходовано ${value}`,
    cache: "кэш",
    expired: "истёк",
    compacted: "сжат",
    missed: "промах",
    causes: { model: "смена модели", lapsed: "истёк срок", prefix: "изменилось начало" },
    underMinute: "< 1 мин",
    cost: (usd) => (usd >= 100 ? `≈ ${Math.round(usd)} $` : `≈ ${usd.toFixed(2).replace(".", ",")} $`),
    costWhole: (usd) => (usd < COST_MIN ? "0 $" : usd < 0.5 ? "< 1 $" : `≈ ${Math.round(usd)} $`),
    waiting: {
      reading: "Появится при следующем замере.",
      response: "Появится со следующим ответом.",
      speed: (tokens) => `Появится со следующим ответом от ${tokens} токенов.`,
    },
    resetsAt: (time, left) => `Сброс: ${time} (через ${left})`,
    locale: "ru-RU",
    balanceLeft: (value) => `осталось ${value}`,
    weekdays: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"],
    dayParts: ["ночью", "утром", "днём", "вечером"],
    dayPartsShort: ["ночью", "утром", "днём", "вечером"],
    dayPart: (day, part) => `${day} ${part}`,
    night: (day, next) => `в ночь на ${next}`,
    date: (day, d, m) => `${day} ${d}.${m}`,
    runOut: (when) => `⚠ кончится ${when}`,
    runOutShort: (when) => `⚠ ${when}`,
    runOutTip: (when) => `Темп недели: 100% к ${when}.`,
    recentOut: (over, when) => `Темп последних ${over}: 100% к ${when}.`,
    recentLasts: (over) => `Темп последних ${over}: хватит до сброса.`,
    lastPrompt: (usd) => `+${usd.toFixed(2).replace(".", ",")} $`,
    lastPrompt5h: (points) => `+${decimal(points).replace(".", ",")}% 5ч`,
    share: (x) => `${decimal(x).replace(".", ",")}%`,
    weekEnd: (pct, day) => `→ ${pct} ${day}`,
    weekEndTip: (pct) => `Темп недели: ${pct} к сбросу.`,
    perDay: "в день",
    workWeek: "Темп считается только по будням (пн–пт).",
    perDayShort: (pct) => `${pct}/день`,
    dayTips: {
      budget: (left, pct) => `Осталось ${left}. Тратьте не больше ${pct} в день.`,
      today: (pct) => `Сегодня: +${pct}.`,
    },
    toRewrite: (tokens) => `${tokens} к перезаписи`,
    newThread: "новый тред",
    money: (usd) => (usd < 0.01 ? "< 0,01 $" : `${amount(usd).replace(".", ",")} $`),
    atStake: (what) => `под угрозой ${what}`,
    tips: {
      warm: (time, oneHour, basis) => `Кэш тёплый до ${time} (срок жизни ${oneHour ? "1 час" : "5 минут"}, ${basis}).`,
      basis: { configured: "из настроек", observed: "замерен", assumed: "предполагается" },
      lastRead: (share, tokens) => `Последнее сообщение: ${share} прочитано из кэша (${tokens}).`,
      costs: (read, rewrite) => `Чтение контекста: ${read} за сообщение. Если кэш истечёт: ${rewrite} на повторную запись.`,
      saved: (usd) => `Этот тред: кэш сэкономил ${usd}.`,
      soon: (time, tokens, costs) =>
        `Кэш истекает в ${time}. Отправь следующее сообщение до этого, иначе ${tokens} токенов запишутся заново${costs ? ` (${costs.rewrite} вместо ${costs.read})` : ""}.`,
      expired: (tokens, cost) => `Следующее сообщение заново запишет весь контекст (${tokens}) по полной цене${cost ? `, ${cost}` : ""}.`,
      moved: (from, to, tokens, cost, until) =>
        `Модель сменилась (${from} → ${to}): кэш не переносится. Следующее сообщение заново запишет весь контекст (${tokens}) по цене ${to}${cost ? `, ${cost}` : ""}. Если вернуться к ${from} до ${until}, её кэш ещё сработает.`,
      compact: "Сделай /compact перед продолжением: перезаписываемый контекст будет меньше.",
      newThread: "Новый тред избавит от перезаписи; сжатие прочитает всё заново.",
      missed: (share, cause, tokens, surcharge) =>
        `Это сообщение прочитало из кэша только ${share} (${cause}): ${tokens} токенов записаны заново${surcharge ? `, на ${surcharge} дороже, чем сообщение из кэша` : ""}.`,
      compacted: "Сжато: следующее сообщение запишет новый, меньший кэш.",
    },
    agents: (n) => `${n} ${plural(n, "агент", "агента", "агентов")}`,
    agentsRunning: (running, n) => `${running} в работе · ${n}`,
    speed: (rate) => `${rate} ток/с`,
    speedTips: {
      wait: (seconds) => `Последний ответ: первый токен через ${seconds.replace(".", ",")} с`,
      average: (rate) => `Последний промпт: в среднем ${rate}`,
    },
    costTips: {
      total: (usd) => `Стоимость треда ${usd}`,
      plan: "По ценам API: подписка не тарифицируется по токенам, это идёт в зачёт её лимитов.",
      api: "По прайсовым ценам API.",
      last: (what) => `Последний промпт: ${what}`,
    },
    team: {
      title: (n, running) => `Агенты в треде: ${n}${running ? ` (в работе: ${running})` : ""}`,
      line: (label, usd, share) => `${label}: ${usd}${share ? ` · ${share}` : ""}`,
      main: (model) => `${model} · основной тред`,
      group: (model, n) => `${model} · ${n} ${plural(n, "агент", "агента", "агентов")}`,
      detail: (efforts, tokens) => `  ${efforts ? `усилие ${efforts} · ` : ""}${tokens} токенов`,
      efforts: { low: "низкое", medium: "среднее", high: "высокое", xhigh: "очень высокое", max: "макс." },
      none: "В этом треде пока нет субагентов.",
      running: (model, description, time) => `В работе: ${model} · «${description}» · ${time}`,
      saved: (usd, model) => `Делегирование: сэкономлено ${usd} по сравнению с ${model}.`,
      doing: (tool, n) => `  ↳ ${tool} · ${n} ${plural(n, "вызов", "вызова", "вызовов")}`,
      batch: (n, wall, usd) => `Последняя группа: ${n} ${plural(n, "агент", "агента", "агентов")} за ${wall}${usd ? ` · ${usd}` : ""}`,
      batchHow: (together, calls) =>
        [together ? `${together.toFixed(1).replace(".", ",")}× параллельно` : "", calls ? `${calls} ${plural(calls, "вызов", "вызова", "вызовов")} ${plural(calls, "инструмента", "инструментов", "инструментов")}` : ""].filter(Boolean).join(" · "),
    },
    icons: { five_hour: "Лимит на 5 часов", seven_day: "Лимит на 7 дней", spend_limit: "Лимит расходов", reset: "Сброс через", context: "Контекст", cache: "Кэш промпта", speed: "Скорость вывода", cost: "Стоимость сессии", lastPrompt: "Последний промпт", agents: "Агенты", day: "Бюджет на день", weekEnd: "Конец недели при этом темпе", balance: "Баланс" },
    go: {
      quote: (g) => `«${g}»`,
      message: (list) => `Даю согласие на все GO: ${list.join(", ")}`,
      click: "Нажмите OK: одобрить все",
      alt: "Все GO",
    },
  },
};
let T = TEXT.en;

// Russian plural: 1 агент, 2 агента, 5 агентов.
function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// 2.32, or 182 from 100 dollars (cents dropped).
function amount(usd) {
  return Math.round(usd * 100) >= 10_000 ? String(Math.round(usd)) : usd.toFixed(2);
}

// "≈ $2.32"; under a cent, "< $0.01" alone.
function approx(usd) {
  return usd < 0.01 ? T.money(usd) : `≈ ${T.money(usd)}`;
}

// ---------- Context weather (Token Weather) ----------

const HISTORY = 12;
const BARS = "▁▂▃▄▅▆▇█";
const FORECAST = [
  // Single-column symbols, no emoji: they line up in every font.
  { upTo: 25, id: "clear", icon: "☀", color: "yellow" },
  { upTo: 50, id: "cloudy", icon: "☁", color: "cyan" },
  { upTo: 75, id: "showers", icon: "☂", color: "blue" },
  { upTo: 90, id: "storm", icon: "☇", color: "magenta" },
  { upTo: Infinity, id: "compact", icon: "↯", color: "red" },
];

// Turn bars: tokens added by each recent prompt; the current prompt takes the weather's tint
// (colors readable on light and dark backgrounds), earlier ones stay grey.
const TURN_BARS = 5;
const SPARK = { height: 14, bar: 5.5, gap: 2 };
const PAST_BAR = "rgba(127,127,127,0.45)";
const SPARK_COLORS = { yellow: "#e0b000", cyan: "#1ba1c4", blue: "#2f68c0", magenta: "#b04fc0", red: "#d64545" };

// Weather icons drawn in the app (the terminal keeps FORECAST's Unicode symbols): filled,
// 15 px, each in its own tint. "Compact soon" redraws the ↯ zigzag with a thick stroke.
const WEATHER_ICON_SIZE = 15;
const WEATHER_ICONS = {
  clear: (c) =>
    `<circle cx="12" cy="12" r="4.5" fill="${c}"/><path fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>`,
  cloudy: (c) =>
    `<path fill="${c}" stroke="${c}" stroke-width="1.5" stroke-linejoin="round" d="M7 18.5a3.75 3.75 0 0 1-.4-7.48A5.6 5.6 0 0 1 17.2 9.6a4.45 4.45 0 0 1 .3 8.9z"/>`,
  showers: (c) =>
    `<path fill="${c}" stroke="${c}" stroke-width="1.5" stroke-linejoin="round" d="M7 14.5a3.25 3.25 0 0 1-.35-6.48A5 5 0 0 1 16.2 6.8a3.85 3.85 0 0 1 .3 7.7z"/><path fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" d="M8.5 17.5l-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5"/>`,
  storm: (c) => `<path fill="${c}" stroke="${c}" stroke-width="1.5" stroke-linejoin="round" d="M13.5 2 5 13.5h6.5L10.5 22 19 10.5h-6.5z"/>`,
  compact: (c) =>
    `<path fill="none" stroke="${c}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" d="M14 2 7 12h8l-5 9M14.5 18.8 10 21l-.5-5"/>`,
};
const WEATHER_ICON_COLORS = { clear: "#e0b000", cloudy: "#8ea3b8", showers: "#2f68c0", storm: "#b04fc0", compact: "#d64545" };

// Hover cards: the app shows no SVG <title> tooltip, so each pill carries a card of its own,
// hidden until the pointer is over the pill, drawn above the band, in the app theme's own
// background and outline colors (tested in the app against a fixed dark card: this one reads better).
const CARD = { back: "background", line: "subtle", rule: "─".repeat(12) };
function hoverCard(Box, Text, tip, footer = "") {
  const lines = tip ? String(tip).split("\n") : [];
  const rows = lines.map((line, i) => Text(line.startsWith("  ") ? { key: "t" + i, dimColor: true, children: line } : { key: "t" + i, children: line }));
  if (footer && rows.length > 0) rows.push(Text({ key: "rule", dimColor: true, children: CARD.rule }));
  if (footer) rows.push(Text({ key: "footer", bold: true, children: footer }));
  // No key: a keyed Box would scope its own hover, and a hidden one is never hovered.
  return Box({
    position: "absolute",
    bottom: 1,
    left: 0,
    display: "none",
    hover: { display: "flex" },
    flexDirection: "column",
    paddingX: 1,
    paddingY: 0,
    borderStyle: "round",
    borderColor: CARD.line,
    backgroundColor: CARD.back,
    // An indented line is a detail of the one above it: dim.
    children: rows,
  });
}

// The weather word goes to the pill's hover card: the pill keeps the tokens alone.
function weatherSvg(id) {
  const draw = WEATHER_ICONS[id];
  if (!draw) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WEATHER_ICON_SIZE}" height="${WEATHER_ICON_SIZE}" viewBox="0 0 24 24">${draw(WEATHER_ICON_COLORS[id])}</svg>`;
}

function weatherIcon(Svg, id, alt) {
  return Svg({ key: "icon", source: weatherSvg(id), alt, width: WEATHER_ICON_SIZE, height: WEATHER_ICON_SIZE });
}

// Context readings: { tokens, window, percent }, oldest first.
let readings = [];
// Each session's readings are kept in $.store, so the bars come back after a restart.
const TURNS_PREFIX = "turns:";
const TURNS_KEEP_MS = 8 * 24 * 3_600_000;
const TURNS_SWEEP_KEY = "sweep:turns";
let turnsKey = null;
let hasConversationMoved = false;

// ---------- Account limits ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Length of each window; without one (spend cap), no elapsed-time marker.
const SPANS = { five_hour: 5 * HOUR, seven_day: 7 * DAY };
// Display order; an unknown window goes last.
const ORDER = ["five_hour", "seven_day", "spend_limit"];
const PACE_WARN = 6;
const PACE_ALERT = 12;
const PACE_MIN_ELAPSED = 10;
const USED_WARN = 75;
const USED_ALERT = 90;
// Limits belong to the account: the latest reading, across sessions, lives in $.store.
const SHARED_KEY = "limits";
let limitsKey = SHARED_KEY;

// Latest known reading: { at (ms), list: SessionRateLimit[] }.
let limits = { at: 0, list: [] };

// 7-day pace: readings of the week's share used, one per half hour over two days, kept in $.store
// across sessions ({ at, used, resetsAt }, oldest first). The pace is read over the last day, or
// over the whole week while fewer than six hours are known; shown only after a day of the week
// and 15% used, when the limit would run out before the reset.
const WEEK_KEY = "week";
let weekKey = WEEK_KEY;
const WEEK_GAP = 30 * MINUTE;
const WEEK_KEEP = 2 * DAY;
const PACE_SPAN = DAY;
const PACE_MIN_SPAN = 6 * HOUR;
const OUT_MIN_ELAPSED = DAY;
const OUT_MIN_USED = 15;
const OUT_ALERT = DAY;
let week = [];
let ticker = null;
// The workWeek option: the 7-day pace counts Monday to Friday only (the machine's time zone),
// for those who leave Claude Code alone at the weekend (#11).
let workWeek = false;

function isWorkDay(ms) {
  const day = new Date(ms).getDay();
  return day >= 1 && day <= 5;
}

// The time between a and b that counts toward the week's pace: all of it, or its workdays.
function counted(a, b) {
  if (!workWeek) return Math.max(0, b - a);
  let total = 0;
  for (let t = a; t < b; ) {
    const next = Math.min(b, new Date(t).setHours(24, 0, 0, 0));
    if (isWorkDay(t)) total += next - t;
    t = next;
  }
  return total;
}

// The instant when `amount` of counted time has passed after `from`; null if not before `limit`.
function countedAfter(from, amount, limit) {
  if (!workWeek) return from + amount < limit ? from + amount : null;
  let rest = amount;
  for (let t = from; t < limit; ) {
    const next = Math.min(limit, new Date(t).setHours(24, 0, 0, 0));
    if (isWorkDay(t)) {
      if (next - t > rest) return t + rest;
      rest -= next - t;
    }
    t = next;
  }
  return null;
}

// ---------- Prompt cache ----------

// The cache keeps the start of the conversation for 5 minutes, or 1 hour; each request that
// reads it starts the time again, counted from the request's start. Once it lapses, the next
// message writes the whole context again. Mods get the token counts, not the lifetime: it is
// inferred (Claude Code's rules, then what the traffic shows).
const TTL = { "5m": 5 * MINUTE, "1h": HOUR };
// Yellow under 10 minutes left.
const CACHE_SOON = 10 * MINUTE;
// From this context size, an expired cache suggests /compact before going on.
const COMPACT_AT = 100_000;
// From this one, a new thread instead: after a pause the next message writes the whole context
// again at full price; a new thread avoids that rewrite, a compaction would read it all again.
const LARGE_CONTEXT = 300_000;
// A request that read less than half its prompt from the cache, and wrote more than this, missed.
const MISS_SHARE = 50;
const MISS_WRITE = 1_000;
// From this share read from the cache, the pill shows the time left alone.
const GOOD_HIT = 90;
// Last main-loop request: { at, model, read, write, fresh, cause, main }; main is the session's
// model when it was made.
let cache = null;
// The session's model as /model shows it, read at each drawing: a cache belongs to its model,
// so a switch since the last request means the next one writes the whole context again.
let mainNow = "";
// True from a compaction of the main conversation until its next request: the cache that
// request writes is a new one, neither expired nor missed.
let compacted = false;
// Lifetime seen in the traffic ("5m" | "1h"), which beats the rules.
let seenTtl = null;
// What the cache saved this session, in dollars: each request's tokens read from the cache,
// at the input price minus the cache-read price.
let savedUsd = 0;

// Anthropic first-party list prices, USD per million tokens, as of 2026-12-23: input and cache
// read. Cache writes follow from input: 1.25× for the 5-minute lifetime, 2× for 1 hour; output
// is 5× input for every model here (OUTPUT).
// "over" holds the prices of prompts above "at" tokens, for a model priced by prompt size.
// Update this table, and its date, when the prices change. A model missing here shows tokens only.
const PRICES = {
  "claude-fable-5-2": { input: 8, read: 0.2 },
  "claude-mythos-5-2": { input: 8, read: 0.2 },
  "claude-fable-5-1": { input: 10, read: 0.25 },
  "claude-mythos-5-1": { input: 10, read: 0.25 },
  "claude-fable-5": { input: 10, read: 1 },
  "claude-mythos-5": { input: 10, read: 1 },
  "claude-opus-5-6": { input: 4, read: 0.2 },
  "claude-opus-5-5": { input: 4, read: 0.2 },
  "claude-opus-5": { input: 5, read: 0.5 },
  "claude-opus-4-8": { input: 5, read: 0.5 },
  "claude-opus-4-7": { input: 5, read: 0.5 },
  "claude-opus-4-6": { input: 5, read: 0.5 },
  "claude-opus-4-5": { input: 5, read: 0.5 },
  "claude-opus-4-1": { input: 15, read: 1.5 },
  "claude-opus-4": { input: 15, read: 1.5 },
  "claude-sonnet-5-6": { input: 2, read: 0.1 },
  "claude-sonnet-5-5": { input: 2, read: 0.1 },
  "claude-sonnet-5": { input: 2, read: 0.2 },
  "claude-sonnet-4-6": { input: 3, read: 0.3 },
  "claude-sonnet-4-5": { input: 3, read: 0.3 },
  "claude-haiku-5-5": { input: 0.1, read: 0.01, over: { at: 100_000, input: 0.5, read: 0.05 } },
  "claude-haiku-4-5": { input: 1, read: 0.1 },
};
const OUTPUT = 5;
// Environment switches read at session start.
let cacheEnv = {};
let wakeTimer = null;
let wakeAt = 0;
const AGENT_POLL_GAP = 10_000;
const AGENT_AT_WORK = new Set(["pending", "running"]);
let cacheKey = "";

const COST_MIN = 0.005;
// Session cost in dollars, as /cost totals it; null where the host keeps no ledger.
let cost = null;
let isCostWaiting = false;
// What the last prompt added to it (its subagents included), and the total it started from.
let lastPrompt = null;
let promptBase = null;
// The same in points of the 5-hour limit (an account figure: other sessions running at the
// same time count in it), and the reading it started from.
let lastPrompt5h = null;
let promptBase5h = null;
let promptReset5h = null;

// Subagents running now: { id, description, type }.
let agents = [];
let agentsKey = "";
// Every subagent this thread ran, by id: { model, effort, usd, priced, input, read, write, output,
// at, description, type }. Its requests are counted at list prices as they come back.
let team = {};
// Each agent's latest tool call and its calls so far ({ text, calls }), and when each agent ran
// ({ from, to, seen, busy, ran, parentId }): the agents card's running lines and last batch. Kept in
// memory only. After agentpane (xuanji86/claude-agentpane, MIT).
let activity = {};
// Agents whose last response asked for tools still running.
let waiting = {};
let runs = {};
// The runs that ended before their agent ran again (a teammate woken, an agent resumed), each in its
// own batch: { id, from, to, ran, parentId, calls, usd, priced }.
let past = [];
let activityDirty = false;
// A start more than 30 s after everything before it had ended opens a new batch.
const BATCH_GAP = 30_000;
// An agent the list no longer names counts as ended after a minute without a request or a tool call.
const IDLE = 60_000;
// One stuck inside a call (a stalled try) counts as ended after ten minutes without a trace.
const STALLED = 10 * MINUTE;

// ---------- Output speed ----------

const SPEED_MIN_TOKENS = 100;
const SPEED_MIN_TIME = 1_000;
const SPEED_MAX_GAP = 30_000;
const SPEED_MAX_RATE = 3_000;
let speed = null;

async function* timeStream($, stream) {
  const timing = { firstAt: null, lastAt: null, gapMax: 0 };
  for await (const chunk of stream) {
    const chunkAt = await $.clock.now();
    timing.firstAt ??= chunkAt;
    timing.gapMax = Math.max(timing.gapMax, chunkAt - (timing.lastAt ?? chunkAt));
    timing.lastAt = chunkAt;
    yield chunk;
  }
  return { response: await stream.result, timing };
}

function speedRate({ tokens, time }) {
  return (tokens / time) * 1000;
}

function recordSpeed(turnId, requestAt, { firstAt, lastAt, gapMax }, { stopReason, usage, serverToolUses }) {
  const { model } = usage;
  if (speed?.model !== model) speed = null;
  if (firstAt === null || !stopReason) return;
  const tokens = usage.output_tokens ?? 0;
  const serverToolTime = (serverToolUses ?? []).reduce((total, use) => total + Math.max(0, (use.endedAt ?? use.startedAt) - use.startedAt), 0);
  const time = lastAt - firstAt - serverToolTime;
  if (tokens < SPEED_MIN_TOKENS || time < SPEED_MIN_TIME) return;
  if (gapMax - serverToolTime > SPEED_MAX_GAP || speedRate({ tokens, time }) > SPEED_MAX_RATE) return;
  const prompt = speed?.prompt.turnId === turnId ? speed.prompt : { tokens: 0, time: 0 };
  speed = { model, tokens, time, wait: firstAt - requestAt, prompt: { turnId, tokens: prompt.tokens + tokens, time: prompt.time + time } };
}

function speedText(measured) {
  return T.speed(Math.round(speedRate(measured)));
}

function speedTip() {
  return [T.speedTips.wait(decimal(speed.wait / 1000)), T.speedTips.average(speedText(speed.prompt))].join("\n");
}

function speedBlock({ Text, Svg }, mode) {
  const parts = [];
  if (mode === "svg") parts.push(icon(Svg, "i", "bolt", ICON_COLORS.speed, T.icons.speed));
  if (!speed) return { key: "speed", tint: TINTS.speed, parts: [...parts, waitingValue(Text)], tip: T.waiting.speed(SPEED_MIN_TOKENS) };
  parts.push(Text({ key: "v", bold: true, children: speedText(speed) }));
  return { key: "speed", tint: TINTS.speed, parts, tip: speedTip() };
}

// ---------- Layout ----------

const SEP = "│";
const TEXT_CELLS = 6;
// 68 px: the band fits one line in the app with room to spare. Twice as long when the weekly
// limit is alone: the 5-hour pill left its place, and a longer bar reads better.
const GAUGE = { width: 68, solo: 136, height: 9 };
const TONES = {
  calm: { svg: "#3fa66b", text: "green" },
  // The theme's "yellow" is bright yellow in the app, unreadable on the yellow pill: a deep amber.
  fast: { svg: "#d9962b", text: "#a8690a" },
  alert: { svg: "#d64545", text: "red" },
};
const TRACK = "rgba(127,127,127,0.2)";
// Hatching of the gap when using slower than time: grey stripes on the gauge's track.
const HATCH = { back: "rgba(127,127,127,0.16)", line: "rgba(127,127,127,0.6)" };
// Desktop pills: a light tint and a slightly stronger outline per block.
const TINTS = {
  context: ["rgba(47,104,192,0.10)", "rgba(47,104,192,0.28)"],
  five_hour: ["rgba(63,166,107,0.13)", "rgba(63,166,107,0.32)"],
  seven_day: ["rgba(140,100,210,0.13)", "rgba(140,100,210,0.32)"],
  spend_limit: ["rgba(184,140,40,0.13)", "rgba(184,140,40,0.34)"],
  calm: ["rgba(27,161,196,0.11)", "rgba(27,161,196,0.30)"],
  fast: ["rgba(217,150,43,0.14)", "rgba(217,150,43,0.36)"],
  alert: ["rgba(214,69,69,0.12)", "rgba(214,69,69,0.36)"],
  speed: ["rgba(125,154,43,0.13)", "rgba(125,154,43,0.34)"],
  cost: ["rgba(184,140,40,0.13)", "rgba(184,140,40,0.34)"],
  agents: ["rgba(196,80,127,0.11)", "rgba(196,80,127,0.32)"],
};
// Small outlined icons in the app, each in its pill's color (the alt text is required: a
// drawing without one is dropped). The clock before a reset time takes the pill's color too.
const ICON_SIZE = 16;
const SMALL_ICON = 14;
const ICONS = {
  // A sun on the horizon: what a day may use. A flag: where the week ends.
  day: (c) =>
    `<path d="M3 18.5h18M6.5 18.5a5.5 5.5 0 0 1 11 0M12 6.5V9M4.8 11.3l1.8 1.8M19.2 11.3l-1.8 1.8" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/>`,
  flag: (c) => `<path d="M6 21V4.5M6 5h11l-2.5 3.5L17 12H6" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  // Gauge and speech bubble are drawn around y=11.5: half a unit down centres them like the others.
  gauge: (c) =>
    `<g transform="translate(0 0.5)"><path d="M3.6 18.5a9.5 9.5 0 1 1 16.8 0" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><path d="M12 14.5l4.3-4.6" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="14.5" r="1.7" fill="${c}"/></g>`,
  calendar: (c) =>
    `<rect x="3" y="4.5" width="18" height="17" rx="3" fill="none" stroke="${c}" stroke-width="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/><text x="12" y="19.2" font-size="8.5" font-weight="700" font-family="-apple-system,Helvetica,Arial,sans-serif" text-anchor="middle" fill="${c}">7</text>`,
  // A clock turning back: the time left before the window starts over.
  clockBack: (c) =>
    `<path d="M4.2 13A8 8 0 1 0 6.6 6.2" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/><path d="M3.4 3.6v4.2h4.2" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8v4.6l3 1.8" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/>`,
  clockFace: (c) =>
    `<circle cx="12" cy="12" r="9" fill="${c}" fill-opacity="0.16" stroke="${c}" stroke-width="2"/><path d="M12 7v5.2l3.4 2" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>`,
  bolt: (c) => `<path d="M13.2 2 4 13.6h7.2L10.4 22l9.2-11.6h-7.2z" fill="${c}" fill-opacity="0.18" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>`,
  coin: (c) =>
    `<circle cx="12" cy="12" r="9.5" fill="${c}" fill-opacity="0.16" stroke="${c}" stroke-width="2"/><path d="M15 8.8c-.5-1-1.6-1.6-3-1.6-1.7 0-3 .9-3 2.2s1.3 1.8 3 2.1 3 .9 3 2.2-1.3 2.3-3 2.3c-1.4 0-2.5-.6-3.1-1.6M12 5.6v1.6M12 16.8v1.6" fill="none" stroke="${c}" stroke-width="1.9" stroke-linecap="round"/>`,
  // A speech bubble: what the last prompt cost.
  prompt: (c) =>
    `<g transform="translate(0 0.5)"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z" fill="${c}" fill-opacity="0.14" stroke="${c}" stroke-width="2" stroke-linejoin="round"/><path d="M8.5 8.5h7M8.5 11.5h4.5" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/></g>`,
  // A small robot: subagents at work.
  agents: (c) =>
    `<rect x="4" y="7.5" width="16" height="12.5" rx="3.5" fill="${c}" fill-opacity="0.14" stroke="${c}" stroke-width="2"/><path d="M12 7.5V4M2 12.5v3M22 12.5v3" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="3.2" r="1.3" fill="${c}"/><circle cx="9" cy="13" r="1.5" fill="${c}"/><circle cx="15" cy="13" r="1.5" fill="${c}"/><path d="M9.5 16.8h5" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>`,
};
// Icon color per block: deeper than the pill's tint, readable on light and dark backgrounds.
const ICON_COLORS = { five_hour: "#3a9a62", seven_day: "#8a5fd0", spend_limit: "#b8892a", calm: "#1b9cbe", fast: "#d9962b", alert: "#d64545", speed: "#7d9a2b", cost: "#b8892a", agents: "#c4507f" };
const LIMIT_ICONS = { five_hour: "gauge", seven_day: "calendar", spend_limit: "coin" };
// Columns the terminal may cover at the end of the band.
const RESERVED_COLUMNS = 2;

export function register(on, options) {
  const language = options?.language;
  goOn = options?.goPill !== false && String(options?.goPill).toLowerCase() !== "false";
  workWeek = options?.workWeek === true || String(options?.workWeek).toLowerCase() === "true";
  codexbarChoice = typeof options?.codexbarProvider === "string" && options.codexbarProvider ? options.codexbarProvider : "auto";

  on("session.start", async ($, e, next) => {
    stopTimers();
    T = TEXT[await languageOf($, language)];
    limits = { at: 0, list: [] };
    cacheEnv = await cacheEnvOf($);
    pickLimitsSource(null);
    const { rateLimits } = await openConversation($);
    if ((await surfacesOf($)).length > 0) await startLimits($, rateLimits);
    $.ui.invalidate("ui.render");
    const sessionStart = await next(e);
    void sweepTurns($);
    return sessionStart;
  });

  on("session.attach", async ($, e, next) => {
    const sessionAttach = await next(e);
    if (!ticker) {
      await startLimits($, (await $.session.usage()).rateLimits);
      $.ui.invalidate("ui.render");
    }
    return sessionAttach;
  });

  on("session.end", async ($, e, next) => {
    if (e.reason === "clear") {
      resetConversation();
      isCostWaiting = cost !== null;
      cost = null;
      promptBase = null;
      agents = [];
      agentsKey = "";
      turnsKey = null;
      $.ui.invalidate("ui.render");
    } else if (e.reason === "resume") hasConversationMoved = true;
    else stopTimers();
    return next(e);
  });

  // Each main-loop request: how much of its prompt the cache served (subagents have their own).
  // A subagent's request goes to its line in the agents card: model, effort, tokens, cost.
  on("turn.step", async function* ($, e, next) {
    goStep($, e);
    if (e.agentId) {
      const id = e.agentId;
      if (!runs[id] && (await refreshAgents($))) $.ui.invalidate("ui.render");
      const at = await $.clock.now();
      // The tools the last response asked for have run: the agent is back at the model.
      if (waiting[id]) {
        waiting[id] = false;
        touch(id, at, -1);
      }
      touch(id, at, 1);
      await scheduleWake($);
      let result;
      try {
        result = yield* next(e);
      } finally {
        try {
          touch(id, await $.clock.now(), -1);
        } catch {}
      }
      if (result?.usage) recordAgentStep(id, at, result.usage, e.model, e.effort);
      // The tools the response asks for, by name only: the card never shows their arguments.
      // Read from the response, the mod never stands in a tool call's way.
      try {
        const uses = result?.toolUses ?? [];
        if (runs[id] && uses.length) {
          const a = (activity[id] ??= { text: "", calls: 0 });
          a.text = toolText(uses[uses.length - 1].name);
          a.calls += uses.length;
          activityDirty = true;
          // Still at work while they run, however long.
          if (result.stopReason === "tool_use") {
            waiting[id] = true;
            touch(id, await $.clock.now(), 1);
          }
        }
      } catch {}
      await scheduleWake($);
      return result;
    }
    const at = await $.clock.now();
    const { response: result, timing } = yield* timeStream($, next(e));
    if (result?.usage) {
      recordSpeed(e.turnId, at, timing, result);
      recordRequest(at, result.usage, e.model);
      mainNow = await sessionModel($);
      if (cache && mainNow) cache.main = mainNow;
      // The request may have started an agent.
      await refreshAgents($);
      $.ui.invalidate("ui.render");
      await scheduleWake($);
    }
    return result;
  });

  // One context reading after each main turn (not subagents' turns).
  on("turn.complete", async ($, e, next) => {
    const result = await next(e);
    goAnswer($, e);
    // A subagent's turn: it may have just finished.
    if (e.agentId) {
      if (waiting[e.agentId]) {
        waiting[e.agentId] = false;
        touch(e.agentId, await $.clock.now(), -1);
      }
      await refreshAgents($);
      nameTeam();
      await saveTurns($);
      $.ui.invalidate("ui.render");
      await scheduleWake($);
      return result;
    }
    try {
      const usage = await $.session.usage();
      pushReading(usage.context);
      if (usage.cost) {
        updateCost(usage.cost);
        if (cost === null) lastPrompt = null;
        else if (promptBase !== null && cost >= promptBase) lastPrompt = cost - promptBase;
        promptBase = cost;
      }
      // A window that reset in between gives no share, even when its first reading is not lower.
      const now5h = fiveHourOf(usage.rateLimits);
      if (now5h !== null) {
        const reset = fiveHourReset(usage.rateLimits);
        const same = promptReset5h === null || reset === null || Math.abs(reset - promptReset5h) < MINUTE;
        lastPrompt5h = promptBase5h !== null && same && now5h >= promptBase5h ? Math.round((now5h - promptBase5h) * 10) / 10 : null;
        promptBase5h = now5h;
        promptReset5h = reset;
      }
      await saveTurns($);
      $.ui.invalidate("ui.render");
    } catch {
      // No reading this turn: the line keeps the previous one.
    }
    await refreshCodexbar($);
    await scheduleWake($);
    return result;
  });

  // A compaction of the main conversation: the context drops now, not at the end of the next
  // prompt. Its size comes from the compaction's result (or, missing, the live figures); the
  // next request writes a new cache, which is neither expired nor a miss.
  on("session.compact", async ($, e, next) => {
    const result = await next(e);
    if (e.agentId || e.trigger === "precompute" || !result || typeof result.skip === "string") return result;
    try {
      const last = readings[readings.length - 1];
      if (Number.isFinite(result.tokensAfter) && result.tokensAfter > 0 && last?.window > 0) {
        pushReading({ tokens: result.tokensAfter, window: last.window });
      } else {
        pushReading((await $.session.usage()).context);
      }
      compacted = true;
      await saveTurns($);
      $.ui.invalidate("ui.render");
    } catch {
      // No reading: the line catches up at the end of the next prompt.
    }
    return result;
  });

  on("session.measure", async ($, e, next) => {
    if (!codexbarSource && e.changed.includes("rateLimits") && e.rateLimits.length > 0) await shareLimits($, e.rateLimits);
    if (e.cost) updateCost(e.cost);
    $.ui.invalidate("ui.render");
    return next(e);
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const props = e.props ?? e;
    if (hasConversationMoved) await followConversation($);
    if (props.hasSurvey || cacheEnv.isOfficialProvider === undefined) return next(e);
    const elements = $.ui.resolve(e);
    const now = await $.clock.now();
    mainNow = await sessionModel($);
    const line = drawLine(elements, e.surface, props.bodyColumns ?? 80, now);
    if (!line) return next(e);
    // Mods placed after us draw below our line; an empty drawing adds no blank line.
    const below = await next(e);
    return withGoPill($, e, isBlank(below) ? line : elements.Box({ flexDirection: "column", children: [line, below] }));
  });
}

// "en", "fr" or "ru": the language option when it names one, otherwise the environment's locale.
async function languageOf($, choice) {
  if (choice === "en" || choice === "fr" || choice === "ru") return choice;
  let locale = "";
  try {
    locale = (await $.env.get("LC_ALL")) || (await $.env.get("LC_MESSAGES")) || (await $.env.get("LANG")) || "";
  } catch {
    locale = "";
  }
  if (!locale || locale === "C" || locale === "POSIX") {
    try {
      locale = Intl.DateTimeFormat().resolvedOptions().locale;
    } catch {
      locale = "";
    }
  }
  return /^fr/i.test(locale) ? "fr" : /^ru/i.test(locale) ? "ru" : "en";
}

// ---------- Turns: readings kept per session ----------

async function openConversation($) {
  resetConversation();
  turnsKey = TURNS_PREFIX + (await $.session.id());
  await restoreTurns($);
  const usage = await $.session.usage();
  pushReading(usage.context);
  updateCost(usage.cost);
  if (cost === null) lastPrompt = null;
  promptBase = cost;
  promptBase5h = fiveHourOf(usage.rateLimits);
  promptReset5h = fiveHourReset(usage.rateLimits);
  agents = [];
  agentsKey = "";
  await refreshAgents($);
  nameTeam();
  return usage;
}

async function followConversation($) {
  if (turnsKey === TURNS_PREFIX + (await $.session.id())) return;
  hasConversationMoved = false;
  await openConversation($);
  await scheduleWake($);
}

// Restores this session's readings and cache.
async function restoreTurns($) {
  try {
    const saved = await $.store.get(turnsKey);
    if (!saved || !Array.isArray(saved.readings)) return;
    readings = saved.readings.filter((r) => r && r.window > 0).slice(-HISTORY);
    if (saved.cache && Number.isFinite(saved.cache.at)) cache = saved.cache;
    compacted = saved.compacted === true;
    if (saved.seenTtl === "5m" || saved.seenTtl === "1h") seenTtl = saved.seenTtl;
    if (Number.isFinite(saved.saved) && saved.saved >= 0) savedUsd = saved.saved;
    if (saved.speed?.time > 0 && saved.speed.prompt?.time > 0) speed = saved.speed;
    if (Number.isFinite(saved.lastPrompt)) lastPrompt = saved.lastPrompt;
    if (Number.isFinite(saved.lastPrompt5h)) lastPrompt5h = saved.lastPrompt5h;
    if (saved.team && typeof saved.team === "object") team = saved.team;
  } catch {
    // Unreadable store: the line starts from scratch.
  }
}

async function sweepTurns($) {
  try {
    const now = await $.clock.now();
    const sweptAt = await $.store.get(TURNS_SWEEP_KEY);
    if (now - sweptAt < DAY) return;
    await $.store.set(TURNS_SWEEP_KEY, now);
    for (const key of await $.store.keys()) {
      if (!key.startsWith(TURNS_PREFIX) || key === turnsKey) continue;
      const saved = await $.store.get(key);
      if (!saved || !(now - saved.at < TURNS_KEEP_MS)) await $.store.delete(key);
    }
  } catch {}
}

function stopTimers() {
  ticker?.cancel();
  ticker = null;
  cancelWake();
}

function resetConversation() {
  readings = [];
  cache = null;
  mainNow = "";
  compacted = false;
  seenTtl = null;
  savedUsd = 0;
  speed = null;
  team = {};
  activity = {};
  waiting = {};
  runs = {};
  past = [];
  lastPrompt = null;
  lastPrompt5h = null;
  cacheKey = "";
}

async function saveTurns($) {
  try {
    turnsKey ??= TURNS_PREFIX + (await $.session.id());
    await $.store.set(turnsKey, { at: await $.clock.now(), readings, cache, compacted, seenTtl, saved: savedUsd, speed, lastPrompt, lastPrompt5h, team });
  } catch {
    // Not saved this turn: the bars come back on the next one.
  }
}

// ---------- Limits: shared reading ----------

// Keeps this session's reading and publishes it if it is the most recent known.
async function shareLimits($, list, balance = "") {
  const at = await $.clock.now();
  limits = { at, list: sortLimits(list), ...(balance ? { balance } : {}) };
  let stored = null;
  try {
    stored = await $.store.get(limitsKey);
  } catch {
    stored = null;
  }
  if (!stored || !(stored.at > at)) await $.store.set(limitsKey, limits);
  await recordWeek($, at, list);
}

// Adds a 7-day reading at most every half hour; a new week starts over.
async function recordWeek($, at, list) {
  const w = list.find((l) => l.kind === "seven_day");
  if (!w || !w.resetsAt || !Number.isFinite(w.percentUsed)) return;
  await loadWeek($);
  week = week.filter((s) => s.resetsAt === w.resetsAt && s.at <= at && at - s.at <= WEEK_KEEP);
  const last = week[week.length - 1];
  if (last && at - last.at < WEEK_GAP) return;
  week.push({ at, used: w.percentUsed, resetsAt: w.resetsAt });
  try {
    await $.store.set(weekKey, week);
  } catch {
    // Unwritable store: the pace waits for a later reading.
  }
}

async function loadWeek($) {
  try {
    const saved = await $.store.get(weekKey);
    if (Array.isArray(saved)) week = saved;
  } catch {
    // Unreadable store: keep this session's readings.
  }
}

// Takes another session's reading when it is newer than ours.
async function adoptShared($) {
  try {
    const stored = await $.store.get(limitsKey);
    if (stored && Array.isArray(stored.list) && stored.at > limits.at) limits = { at: stored.at, list: sortLimits(stored.list), ...(typeof stored.balance === "string" && stored.balance ? { balance: stored.balance } : {}) };
  } catch {
    // Unreadable store: keep the local reading.
  }
  await loadWeek($);
}

function pickLimitsSource(source) {
  codexbarSource = source;
  codexbarFetchedAt = 0;
  codexbarFetch = null;
  const limitsScope = source?.scope ?? (cacheEnv.isOfficialProvider ? "" : hostOf(cacheEnv.baseUrl) || "other");
  limitsKey = limitsScope ? `${SHARED_KEY}:${limitsScope}` : SHARED_KEY;
  weekKey = limitsScope ? `${WEEK_KEY}:${limitsScope}` : WEEK_KEY;
  week = [];
}

async function surfacesOf($) {
  try {
    return await $.session.surfaces();
  } catch {
    return [];
  }
}

function isProviderRouted() {
  return !cacheEnv.isOfficialProvider && isLoopbackUrl(urlOf(cacheEnv.baseUrl));
}

async function startLimits($, rateLimits) {
  ticker?.cancel();
  // Every minute: elapsed time moves on, and another session may have measured something newer.
  ticker = $.clock.every(MINUTE, () => refreshBand($));
  if (!cacheEnv.isOfficialProvider && !isProviderRouted()) pickLimitsSource(await codexbarSourceOf($, cacheEnv));
  // On start or reload the local reading may be stale (an idle session): the shared reading
  // wins, and the local one is published only when none exists yet.
  await adoptShared($);
  if (!codexbarSource && limits.list.length === 0 && rateLimits.length > 0) await shareLimits($, rateLimits);
  if (isProviderRouted()) void refreshBand($);
  else await refreshCodexbar($);
  await scheduleWake($);
}

async function refreshBand($) {
  await followRoutedProvider($);
  await adoptShared($);
  await refreshCodexbar($);
  await refreshAgents($);
  $.ui.invalidate("ui.render");
  await scheduleWake($);
}

async function followRoutedProvider($) {
  if (!isProviderRouted()) return;
  const source = await codexbarSourceOf($, cacheEnv);
  if ((source?.scope ?? "") === (codexbarSource?.scope ?? "")) return;
  limits = { at: 0, list: [] };
  pickLimitsSource(source);
  $.ui.invalidate("ui.render");
}

function sortLimits(list) {
  const rank = (kind) => (ORDER.includes(kind) ? ORDER.indexOf(kind) : ORDER.length);
  return [...list].sort((a, b) => rank(a.kind) - rank(b.kind) || (a.windowMinutes ?? 0) - (b.windowMinutes ?? 0));
}

// ---------- Limits: CodexBar ----------

const CODEXBAR_APP_CLI = "/Applications/CodexBar.app/Contents/Helpers/CodexBarCLI";
const CODEXBAR_PATH_CLI = "codexbar";
const CODEXBAR_ROUTES = [
  { domain: "api.z.ai", provider: "zai", tokenEnv: "Z_AI_API_KEY" },
  { domain: "open.bigmodel.cn", provider: "zai", tokenEnv: "Z_AI_API_KEY" },
  { domain: "api.kimi.com", path: "/coding", provider: "kimi", tokenEnv: "KIMI_CODE_API_KEY" },
  { domain: "api.kimi.ai", path: "/coding", provider: "kimi", tokenEnv: "KIMI_CODE_API_KEY", env: { KIMI_CODE_BASE_URL: "https://api.kimi.ai/coding/v1" } },
  { domain: "api.moonshot.cn", provider: "moonshot", tokenEnv: "MOONSHOT_API_KEY", env: { MOONSHOT_REGION: "china" } },
  { domain: "api.moonshot.ai", provider: "moonshot", tokenEnv: "MOONSHOT_API_KEY" },
  { domain: "api.minimax.io", provider: "minimax", tokenEnv: "MINIMAX_CODING_API_KEY" },
  { domain: "api.minimax.cn", provider: "minimax", tokenEnv: "MINIMAX_CODING_API_KEY" },
  { domain: "api.minimaxi.com", provider: "minimax", tokenEnv: "MINIMAX_CODING_API_KEY" },
  { domain: "token-plan-cn.xiaomimimo.com", provider: "mimo", tokenEnv: "MIMO_API_KEY", env: { MIMO_TOKEN_PLAN_REGION: "cn" } },
  { domain: "xiaomimimo.com", provider: "mimo" },
  { domain: "api.siliconflow.com", provider: "siliconflow", tokenEnv: "SILICONFLOW_API_KEY", env: { SILICONFLOW_BASE_URL: "https://api.siliconflow.com" } },
  { domain: "siliconflow.cn", provider: "siliconflow" },
  { domain: "coding.dashscope.aliyuncs.com", provider: "alibaba", tokenEnv: "ALIBABA_CODING_PLAN_API_KEY", sourceMode: "api" },
  { domain: "coding-intl.dashscope.aliyuncs.com", provider: "alibaba", tokenEnv: "ALIBABA_CODING_PLAN_API_KEY", sourceMode: "api" },
  { domain: "token-plan.maas.qianwenaiapi.com", provider: "alibabatokenplan" },
  { domain: "token-plan.cn-beijing.maas.aliyuncs.com", provider: "alibabatokenplan" },
  { domain: "token-plan.maas.qwencloudapi.com", provider: "qwencloud" },
  { domain: "token-plan.ap-southeast-1.maas.aliyuncs.com", provider: "qwencloud" },
  { domain: "ark.cn-beijing.volces.com", path: "/api/coding", provider: "doubao", tokenEnv: "ARK_API_KEY" },
  { domain: "ark.cn-beijing.volces.com", path: "/api/plan", provider: "doubao" },
  { domain: "stepfun.com", provider: "stepfun" },
  { domain: "stepfun.ai", provider: "stepfun" },
  { domain: "longcat.chat", provider: "longcat" },
  { domain: "api.deepseek.com", provider: "deepseek", tokenEnv: "DEEPSEEK_API_KEY", sourceMode: "api" },
  { domain: "atlascloud.ai", provider: "atlascloud", tokenEnv: "ATLASCLOUD_API_KEY", sourceMode: "api" },
  { domain: "opencode.ai", path: "/zen/go", provider: "opencodego", tokenEnv: "OPENCODE_API_KEY", sourceMode: "api" },
  { domain: "opencode.ai", path: "/zen", provider: "opencode" },
  { domain: "openrouter.ai", provider: "openrouter", tokenEnv: "OPENROUTER_API_KEY" },
  { domain: "ollama.com", provider: "ollama", tokenEnv: "OLLAMA_API_KEY", sourceMode: "api" },
  { domain: "deepinfra.com", provider: "deepinfra", tokenEnv: "DEEPINFRA_API_KEY" },
  { domain: "ai-gateway.vercel.sh", provider: "vercel", tokenEnv: "AI_GATEWAY_API_KEY" },
  { domain: "api.cline.bot", provider: "clinepass", tokenEnv: "CLINE_API_KEY" },
  { domain: "api.groq.com", provider: "groq", tokenEnv: "GROQ_API_KEY", sourceMode: "api" },
  { domain: "huggingface.co", provider: "huggingface", tokenEnv: "CODEXBAR_HUGGINGFACE_API_KEY" },
  { domain: "api.fireworks.ai", provider: "fireworks", tokenEnv: "CODEXBAR_FIREWORKS_API_KEY" },
  { domain: "api.commandcode.ai", provider: "commandcode", tokenEnv: "COMMAND_CODE_API_KEY", sourceMode: "api" },
  { domain: "venice.ai", provider: "venice", tokenEnv: "VENICE_API_KEY" },
  { domain: "poe.com", provider: "poe", tokenEnv: "POE_API_KEY" },
  { domain: "chutes.ai", provider: "chutes", tokenEnv: "CHUTES_API_KEY" },
  { domain: "neuralwatt.com", provider: "neuralwatt", tokenEnv: "NEURALWATT_API_KEY" },
  { domain: "aixy-gateway.com", provider: "aixy", tokenEnv: "AIXY_API_KEY", baseUrlEnv: "AIXY_BASE_URL" },
  { domain: "llmgateway.io", provider: "devpass", tokenEnv: "DEVPASS_API_KEY" },
  { domain: "sailresearch.com", provider: "sailresearch", tokenEnv: "SAIL_API_KEY" },
  { domain: "trustedrouter.com", provider: "trustedrouter", tokenEnv: "TRUSTEDROUTER_API_KEY" },
  { domain: "abliteration.ai", provider: "abliteration", tokenEnv: "ABLITERATION_API_KEY" },
  { domain: "xkiro.com", provider: "xkiro", tokenEnv: "XKIRO_API_KEY" },
  { domain: "v0.dev", provider: "v0", tokenEnv: "V0_API_KEY" },
  { domain: "charm.land", provider: "hyper", tokenEnv: "HYPER_API_KEY" },
  { domain: "kilo.ai", provider: "kilo", tokenEnv: "KILO_API_KEY" },
  { domain: "aiand.com", provider: "aiand", tokenEnv: "AIAND_API_KEY" },
  { domain: "openclaw.ai", provider: "clawrouter", tokenEnv: "CLAWROUTER_API_KEY", baseUrlEnv: "CLAWROUTER_BASE_URL" },
  { domain: "sofya.co", provider: "sofya", tokenEnv: "SOFYA_API_KEY" },
  { domain: "bob.ibm.com", provider: "ibmbob", tokenEnv: "BOBSHELL_API_KEY" },
  { domain: "api.mistral.ai", provider: "mistral" },
  { domain: "githubcopilot.com", provider: "copilot" },
  { domain: "chatgpt.com", path: "/backend-api/codex", provider: "codex" },
  { domain: "api.openai.com", provider: "openai" },
  { domain: "api.x.ai", provider: "xai" },
  { domain: "generativelanguage.googleapis.com", provider: "gemini" },
  { domain: "api.meta.ai", provider: "muse" },
  { domain: "nousresearch.com", provider: "nous" },
  { domain: "zenmux.ai", provider: "zenmux" },
  { domain: "munito.ai", provider: "munito" },
  { hostPattern: /^bedrock-runtime\.([a-z0-9-]+)\.amazonaws\.com$/, hostEnv: "AWS_REGION", provider: "bedrock" },
  { provider: "litellm", tokenEnv: "LITELLM_API_KEY", baseUrlEnv: "LITELLM_BASE_URL" },
  { provider: "llmproxy", tokenEnv: "LLM_PROXY_API_KEY", baseUrlEnv: "LLM_PROXY_BASE_URL" },
  { provider: "bifrost", tokenEnv: "BIFROST_API_KEY", baseUrlEnv: "BIFROST_BASE_URL" },
  { provider: "sub2api", tokenEnv: "SUB2API_API_KEY", baseUrlEnv: "SUB2API_BASE_URL" },
  { provider: "llmman", tokenEnv: "LLMMAN_API_KEY", baseUrlEnv: "LLMMAN_HOST" },
  { provider: "wayfinder", baseUrlEnv: "WAYFINDER_GATEWAY_URL" },
  { provider: "azureopenai", tokenEnv: "AZURE_OPENAI_API_KEY", baseUrlEnv: "AZURE_OPENAI_ENDPOINT" },
];
const CODEXBAR_WINDOW_KINDS = { 300: "five_hour", 10080: "seven_day" };
const CODEXBAR_GAP = MINUTE;
const CODEXBAR_SLOW_GAPS = { bedrock: HOUR };
const CODEXBAR_BACKOFF = [MINUTE, 2 * MINUTE, 4 * MINUTE, 10 * MINUTE];
const CODEXBAR_TIMEOUT = 30_000;
const CODEXBAR_STALE_MARGIN = 2 * MINUTE;
const CODEXBAR_CHECK_PREFIX = "codexbar-check:";
let codexbarSource = null;
let codexbarFetchedAt = 0;
let codexbarFetch = null;
let codexbarChoice = "auto";

function isPathOf(pathname, prefix) {
  const base = prefix.replace(/\/+$/, "");
  return !base || pathname === base || pathname.startsWith(`${base}/`);
}

function isRouteOf(route, url) {
  if (route.hostPattern) return route.hostPattern.test(url.hostname);
  return Boolean(route.domain) && isHostOf(url.hostname, route.domain) && isPathOf(url.pathname, route.path ?? "/");
}

async function fingerprintOf(text) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest).slice(0, 4)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

const CCSWITCH_DIR = ".cc-switch";
const CCSWITCH_TOKEN_PLACEHOLDER = "PROXY_MANAGED";
const CCSWITCH_DESKTOP_PATH = "/claude-desktop";
const CCSWITCH_CURRENT_KEYS = { claude: "currentProviderClaude", "claude-desktop": "currentProviderClaudeDesktop" };
const CCSWITCH_TIMEOUT = 5_000;
const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

function isLoopbackUrl(url) {
  return Boolean(url) && LOOPBACK_HOSTS.includes(url.hostname);
}

function sqlText(text) {
  return `'${String(text).replaceAll("'", "''")}'`;
}

function isCcswitchUrl(url, sessionToken) {
  return isLoopbackUrl(url) && (sessionToken === CCSWITCH_TOKEN_PLACEHOLDER || isPathOf(url.pathname, CCSWITCH_DESKTOP_PATH));
}

let ccswitchProfile = null;

async function outputOf($, request, limitMs) {
  const child = $.process.spawn(request);
  const limitTimer = $.clock.after(limitMs, () => void child.return({ code: null, signal: null }));
  let stdout = "";
  try {
    for await (const { stream, text } of child) if (stream === "stdout") stdout += text;
  } finally {
    limitTimer.cancel();
  }
  return stdout;
}

async function ccswitchStampOf($, databasePath, profileParts) {
  const files = await Promise.all([databasePath, `${databasePath}-wal`].map((path) => $.fs.stat(path).catch(() => null)));
  return files[0] ? JSON.stringify([...profileParts, ...files.map((file) => file && [file.mtimeMs, file.size])]) : "";
}

async function ccswitchUpstreamOf($, url, sessionToken) {
  if (!isCcswitchUrl(url, sessionToken)) return null;
  let home = "";
  try {
    home = (await $.env.get("HOME")) || "";
  } catch {
    home = "";
  }
  if (!home) return null;
  const dir = `${home}/${CCSWITCH_DIR}`;
  const app = isPathOf(url.pathname, CCSWITCH_DESKTOP_PATH) ? "claude-desktop" : "claude";
  let currentId = "";
  try {
    const settings = JSON.parse(await $.fs.read(`${dir}/settings.json`));
    currentId = typeof settings?.[CCSWITCH_CURRENT_KEYS[app]] === "string" ? settings[CCSWITCH_CURRENT_KEYS[app]] : "";
  } catch {
    currentId = "";
  }
  const databasePath = `${dir}/cc-switch.db`;
  const profileStamp = await ccswitchStampOf($, databasePath, [app, currentId]);
  if (!profileStamp || profileStamp !== ccswitchProfile?.stamp) {
    const query = `SELECT settings_config FROM providers WHERE app_type = ${sqlText(app)} AND (id = ${sqlText(currentId)} OR is_current = 1) ORDER BY id = ${sqlText(currentId)} DESC LIMIT 1`;
    try {
      const [row] = JSON.parse((await outputOf($, { argv: ["sqlite3", "-readonly", "-json", databasePath, query] }, CCSWITCH_TIMEOUT)) || "[]");
      ccswitchProfile = { stamp: profileStamp, env: JSON.parse(row?.settings_config ?? "null")?.env };
    } catch {
      ccswitchProfile = null;
      return null;
    }
  }
  const profileEnv = ccswitchProfile.env;
  const baseUrl = typeof profileEnv?.ANTHROPIC_BASE_URL === "string" ? profileEnv.ANTHROPIC_BASE_URL.trim() : "";
  if (!urlOf(baseUrl) || isLoopbackUrl(urlOf(baseUrl))) return null;
  const token = [profileEnv.ANTHROPIC_AUTH_TOKEN, profileEnv.ANTHROPIC_API_KEY].find((t) => typeof t === "string" && t.trim()) ?? "";
  return { baseUrl, token: token.trim() };
}

async function sessionTokenOf($) {
  try {
    return (await $.env.get("ANTHROPIC_AUTH_TOKEN")) || (await $.env.get("ANTHROPIC_API_KEY")) || "";
  } catch {
    return "";
  }
}

async function codexbarSourceOf($, env) {
  if (codexbarChoice === "off") return null;
  const sessionToken = await sessionTokenOf($);
  const upstream = await ccswitchUpstreamOf($, urlOf(env.baseUrl), sessionToken);
  const url = urlOf(upstream?.baseUrl ?? env.baseUrl);
  const matched = url ? CODEXBAR_ROUTES.find((r) => isRouteOf(r, url)) : null;
  const cloud = !url && env.cloudProvider ? { provider: env.cloudProvider } : null;
  const chosen = codexbarChoice === "auto" ? null : (CODEXBAR_ROUTES.find((r) => r.provider === codexbarChoice) ?? { provider: codexbarChoice });
  const route = matched ?? cloud ?? chosen;
  if (!route) return null;
  const routeEnv = { ...route.env };
  const hostValue = url && route.hostPattern ? route.hostPattern.exec(url.hostname)?.[1] : undefined;
  if (route.hostEnv && hostValue) routeEnv[route.hostEnv] = hostValue;
  if (url && route.baseUrlEnv) routeEnv[route.baseUrlEnv] = url.origin;
  const isProxyToken = sessionToken === CCSWITCH_TOKEN_PLACEHOLDER || (isLoopbackUrl(url) && !route.baseUrlEnv);
  const token = upstream ? upstream.token : isProxyToken ? "" : sessionToken;
  if (token && route.tokenEnv) routeEnv[route.tokenEnv] = token;
  const scope = [route.provider, url?.hostname ?? "", token ? await fingerprintOf(token) : ""].filter(Boolean).join(":");
  const checkGap = CODEXBAR_SLOW_GAPS[route.provider] ?? CODEXBAR_GAP;
  return { provider: route.provider, sourceMode: route.sourceMode ?? "", scope, env: routeEnv, checkGap, staleAfter: checkGap + CODEXBAR_STALE_MARGIN };
}

async function refreshCodexbar($) {
  const source = codexbarSource;
  if (!source || codexbarFetch) return;
  const now = await $.clock.now();
  const check = await codexbarCheckOf($, source);
  const backoff = check.failures > 0 ? CODEXBAR_BACKOFF[Math.min(check.failures, CODEXBAR_BACKOFF.length) - 1] : 0;
  if (now - Math.max(check.at, limits.at, codexbarFetchedAt) < Math.max(source.checkGap, backoff)) return;
  codexbarFetchedAt = now;
  await saveCodexbarCheck($, source, { at: now, failures: check.failures });
  codexbarFetch = fetchCodexbar($, source)
    .then((isRead) => saveCodexbarCheck($, source, { at: now, failures: isRead ? 0 : check.failures + 1 }))
    .finally(() => {
      codexbarFetch = null;
    });
}

async function codexbarCheckOf($, source) {
  try {
    const check = await $.store.get(CODEXBAR_CHECK_PREFIX + source.scope);
    if (check && Number.isFinite(check.at)) return { at: check.at, failures: Number.isFinite(check.failures) ? check.failures : 0 };
  } catch {}
  return { at: 0, failures: 0 };
}

async function saveCodexbarCheck($, source, check) {
  try {
    await $.store.set(CODEXBAR_CHECK_PREFIX + source.scope, check);
  } catch {}
}

async function codexbarCommandsOf($) {
  try {
    return [(await $.fs.exists(CODEXBAR_APP_CLI)) ? CODEXBAR_APP_CLI : CODEXBAR_PATH_CLI];
  } catch {
    return [CODEXBAR_APP_CLI, CODEXBAR_PATH_CLI];
  }
}

async function fetchCodexbar($, source) {
  const argv = ["usage", "--provider", source.provider, ...(source.sourceMode ? ["--source", source.sourceMode] : []), "--format", "json"];
  for (const command of await codexbarCommandsOf($)) {
    let usageText;
    try {
      usageText = await outputOf($, { argv: [command, ...argv], env: source.env }, CODEXBAR_TIMEOUT);
    } catch {
      continue;
    }
    const reading = codexbarReadingOf(usageText, source.provider);
    const isRead = Boolean(reading && (reading.list.length > 0 || reading.balance));
    if (isRead && source === codexbarSource) {
      await shareLimits($, reading.list, reading.balance);
      $.ui.invalidate("ui.render");
    }
    return isRead;
  }
  return false;
}

function codexbarReadingOf(stdout, provider) {
  let payloads;
  try {
    payloads = JSON.parse(stdout);
  } catch {
    return null;
  }
  const payload = (Array.isArray(payloads) ? payloads : [payloads]).find((p) => p?.provider === provider && !p.error);
  const usage = payload?.usage;
  if (!usage) return null;
  const labels = payload.rateWindowLabels ?? {};
  const windows = [
    ...["primary", "secondary", "tertiary"].map((slot) => ({ id: slot, title: labels[slot], window: usage[slot] })),
    ...(Array.isArray(usage.extraRateWindows) ? usage.extraRateWindows : []).filter((extra) => extra?.usageKnown !== false),
  ];
  const kinds = new Set();
  const list = [];
  for (const { id, title, window: w } of windows) {
    if (!w || w.isSyntheticPlaceholder || !Number.isFinite(w.usedPercent)) continue;
    const minutes = w.windowMinutes > 0 ? w.windowMinutes : null;
    if (!minutes && !w.resetsAt) continue;
    const kind = CODEXBAR_WINDOW_KINDS[minutes] ?? `window_${id}`;
    if (kinds.has(kind)) continue;
    kinds.add(kind);
    const name = CODEXBAR_WINDOW_KINDS[minutes] ? "" : String(title ?? w.title ?? "");
    list.push({
      kind,
      percentUsed: Math.round(w.usedPercent * 10) / 10,
      ...(minutes ? { windowMinutes: minutes } : {}),
      ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}),
      ...(name ? { label: fit(name, 12) } : {}),
    });
  }
  const cost = usage.providerCost;
  if (cost?.limit > 0 && Number.isFinite(cost.used)) {
    const spend = {
      kind: "spend_limit",
      percentUsed: Math.round((cost.used / cost.limit) * 1000) / 10,
      ...(cost.resetsAt ? { resetsAt: cost.resetsAt } : {}),
      ...(cost.currencyCode && cost.currencyCode !== "USD" ? { label: cost.currencyCode } : {}),
    };
    const spendShown = Math.min(100, Math.max(0, spend.percentUsed));
    const isSpendRepeat = (limit) => !limit.windowMinutes && limit.resetsAt === spend.resetsAt && Math.abs(limit.percentUsed - spendShown) < 0.5;
    return { list: [...list.filter((limit) => !isSpendRepeat(limit)), spend], balance: balanceOf(usage) };
  }
  return { list, balance: balanceOf(usage) };
}

function balanceOf(usage) {
  const cost = usage.providerCost;
  if (Number.isFinite(cost?.balance)) return moneyText(cost.balance, cost.currencyCode || "USD");
  const rows = (Array.isArray(usage.details) ? usage.details : []).flatMap((section) => (Array.isArray(section?.rows) ? section.rows : []));
  const row = rows.find((r) => /^balance$/i.test(String(r?.label ?? "").trim())) ?? rows.find((r) => /balance/i.test(String(r?.label ?? "")));
  if (row?.value) return fit(String(row.value), 16);
  const login = /^Balance:\s*(.+)$/i.exec(String(usage.loginMethod ?? ""));
  return login ? fit(login[1].trim(), 16) : "";
}

function moneyText(amount, currency) {
  try {
    return new Intl.NumberFormat(T.locale, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

function windowLabel(minutes) {
  if (!(minutes > 0)) return null;
  if (minutes % 1440 === 0) return `${minutes / 1440}${T.day}`;
  if (minutes % 60 === 0) return `${minutes / 60}${T.hour}`;
  return `${minutes}${T.minute}`;
}

// ---------- Limits: reading one window ----------

// What the line shows of a window: share used, time elapsed, tone, grey detail.
function gaugeOf(limit, now) {
  const used = Math.max(0, limit.percentUsed);
  const resetMs = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN;
  const span = SPANS[limit.kind] ?? (limit.windowMinutes > 0 ? limit.windowMinutes * MINUTE : undefined);
  const left = Number.isFinite(resetMs) ? Math.max(0, resetMs - now) : null;
  // The 7-day window against its counted time: all of it, or its workdays with workWeek.
  const whole = limit.kind === "seven_day" && left !== null ? counted(resetMs - span, resetMs) : 0;
  const elapsed = span && left !== null ? bound(whole > 0 ? (counted(resetMs - span, now) / whole) * 100 : ((span - left) / span) * 100) : null;
  const pace = elapsed === null || elapsed < PACE_MIN_ELAPSED ? 0 : used - elapsed;
  const tone = used >= USED_ALERT || pace > PACE_ALERT ? "alert" : used >= USED_WARN || pace > PACE_WARN ? "fast" : "calm";
  const when = left !== null ? duration(left) : "";
  const resetAt = left === null ? "" : limit.kind === "five_hour" ? clockTime(resetMs) : momentOf(resetMs);
  return { kind: limit.kind, label: limit.label ?? T.labels[limit.kind] ?? windowLabel(limit.windowMinutes) ?? limit.kind, used, elapsed, tone, value: T.percent(Math.round(used)), when, resetAt, out: runOutOf(limit, used, now), left, resetMs, end: weekEndOf(limit, used, now), today: todayOf(limit, used, now) };
}

// Where the week ends at its pace so far, in points of the 7-day limit; null in the week's
// first day (a few hours say little) and when it would run out (the warning says when).
function weekEndOf(limit, used, now) {
  if (limit.kind !== "seven_day") return null;
  const resetMs = Date.parse(limit.resetsAt ?? "");
  if (!Number.isFinite(resetMs)) return null;
  const start = resetMs - SPANS.seven_day;
  const over = counted(start, now);
  if (over < OUT_MIN_ELAPSED || now >= resetMs) return null;
  const end = Math.round((used * counted(start, resetMs)) / over);
  return end < 100 ? { end } : null;
}

// The points of the 7-day limit used since midnight, from the readings kept; null unknown.
function todayOf(limit, used, now) {
  if (limit.kind !== "seven_day") return null;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  let base = null;
  for (const s of week) if (s.resetsAt === limit.resetsAt && s.at <= midnight && (!base || s.at > base.at)) base = s;
  // No reading before midnight: known only when the week itself began today, at zero.
  const from = base ? base.used : Date.parse(limit.resetsAt ?? "") - SPANS.seven_day >= midnight ? 0 : null;
  return from !== null && used >= from ? used - from : null;
}

function runOutOf(limit, used, now) {
  if (limit.kind !== "seven_day") return null;
  const resetMs = Date.parse(limit.resetsAt ?? "");
  if (!Number.isFinite(resetMs)) return null;
  const start = resetMs - SPANS.seven_day;
  const over = counted(start, now);
  if (over < OUT_MIN_ELAPSED || used < OUT_MIN_USED || used >= 100) return null;
  // The week's pace decides, as Claude's own usage page does; with workWeek, over workdays.
  const rate = used / over;
  if (!(rate > 0)) return null;
  const at = countedAfter(now, (100 - used) / rate, resetMs);
  if (at === null) return null;
  return { at, left: at - now, recent: recentPace(limit, used, now, resetMs) };
}

// The pace since the reading closest to a day ago (at least six hours old), shown beside the week's.
function recentPace(limit, used, now, resetMs) {
  let base = null;
  for (const s of week) {
    if (s.resetsAt !== limit.resetsAt || now - s.at < PACE_MIN_SPAN) continue;
    if (!base || Math.abs(now - s.at - PACE_SPAN) < Math.abs(now - base.at - PACE_SPAN)) base = s;
  }
  if (!base || !(used > base.used)) return null;
  const over = counted(base.at, now);
  if (!(over > 0)) return null;
  const at = countedAfter(now, (100 - used) * over / (used - base.used), resetMs);
  return { at, over };
}

// "Fri evening": the hours after midnight belong to the day before ("Fri night").
function dayPartOf(ms, short = false) {
  const d = new Date(ms);
  const h = d.getHours();
  const part = h < 6 ? 0 : h < 12 ? 1 : h < 18 ? 2 : 3;
  if (h < 6) return T.night(T.weekdays[(d.getDay() + 6) % 7], T.weekdays[d.getDay()]);
  return T.dayPart(T.weekdays[d.getDay()], (short ? T.dayPartsShort : T.dayParts)[part]);
}

function recentLine(r) {
  if (!r) return "";
  return r.at ? T.recentOut(duration(r.over), momentOf(r.at)) : T.recentLasts(duration(r.over));
}

function dateOf(ms) {
  const d = new Date(ms);
  return T.date(T.weekdays[d.getDay()], String(d.getDate()).padStart(2, "0"), String(d.getMonth() + 1).padStart(2, "0"));
}

function momentOf(ms) {
  return `${dateOf(ms)} ${clockTime(ms)}`;
}

// 3h02, 42 min, 2d23h (2j23h in French, 2д23ч in Russian).
function duration(ms) {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return `${minutes} ${T.minute}`;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}${T.day}${String(hours).padStart(2, "0")}${T.hour}`;
  return `${hours}${T.hour}${String(minutes % 60).padStart(2, "0")}`;
}

// 24-hour time in the machine's time zone; UTC when the runtime has no time zone data.
let clockFormat = null;
function clockTime(ms) {
  try {
    clockFormat ??= new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    return clockFormat.format(ms);
  } catch {
    const d = new Date(ms);
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
  }
}

// The 5-hour window's share used, or null without one.
function fiveHourOf(list) {
  const w = (list ?? []).find((l) => l.kind === "five_hour");
  return w && Number.isFinite(w.percentUsed) ? w.percentUsed : null;
}

// When the 5-hour window resets, in ms; null unknown.
function fiveHourReset(list) {
  const ms = Date.parse((list ?? []).find((l) => l.kind === "five_hour")?.resetsAt ?? "");
  return Number.isFinite(ms) ? ms : null;
}

// 6.5, 12, 0.4: one decimal under 10.
function decimal(x) {
  return x >= 10 ? String(Math.round(x)) : String(Math.round(x * 10) / 10);
}

function bound(percent) {
  return Math.min(100, Math.max(0, percent));
}

// ---------- Prompt cache: requests and lifetime ----------

// Names stay literal: the engine lists the variables a module reads.
async function cacheEnvOf($) {
  const read = async (get) => {
    try {
      return (await get()) || "";
    } catch {
      return "";
    }
  };
  const cloudSwitches = {
    bedrock: isOn(await read(() => $.env.get("CLAUDE_CODE_USE_BEDROCK"))),
    vertexai: isOn(await read(() => $.env.get("CLAUDE_CODE_USE_VERTEX"))),
    foundry: isOn(await read(() => $.env.get("CLAUDE_CODE_USE_FOUNDRY"))),
  };
  const baseUrl = await read(() => $.env.get("ANTHROPIC_BASE_URL"));
  const cloudUrls = {
    bedrock: await read(() => $.env.get("ANTHROPIC_BEDROCK_BASE_URL")),
    vertexai: await read(() => $.env.get("ANTHROPIC_VERTEX_BASE_URL")),
    foundry: await read(() => $.env.get("ANTHROPIC_FOUNDRY_BASE_URL")),
  };
  const isCloud = Object.values(cloudSwitches).some(Boolean);
  const isCloudListPriced = Object.keys(cloudSwitches).some((cloud) => cloudSwitches[cloud] && (!cloudUrls[cloud] || isHostOf(hostOf(cloudUrls[cloud]), CLOUD_DOMAINS[cloud])));
  return {
    off: isOn(await read(() => $.env.get("DISABLE_PROMPT_CACHING"))),
    force5m: isOn(await read(() => $.env.get("FORCE_PROMPT_CACHING_5M"))),
    ttl: await read(() => $.env.get("CLAUDE_CODE_PROMPT_CACHE_TTL")),
    enable1h: isOn(await read(() => $.env.get("ENABLE_PROMPT_CACHING_1H"))),
    ttlSetting: await read(() => $.settings.read({ key: "promptCacheTtl" })),
    baseUrl,
    cloudProvider: ["bedrock", "vertexai"].find((cloud) => cloudSwitches[cloud]) ?? "",
    isOfficialProvider: !isCloud && isAnthropicUrl(baseUrl),
    isListPriced: isCloud ? isCloudListPriced : isAnthropicUrl(baseUrl),
  };
}

const CLOUD_DOMAINS = { bedrock: "amazonaws.com", vertexai: "googleapis.com", foundry: "azure.com" };

function isOn(value) {
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function urlOf(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function hostOf(url) {
  return urlOf(url)?.hostname ?? "";
}

function isHostOf(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function isAnthropicUrl(url) {
  return !url || isHostOf(hostOf(url), "anthropic.com");
}

function configuredTtl() {
  if (cacheEnv.force5m) return "5m";
  return [cacheEnv.ttl, cacheEnv.ttlSetting].find((ttl) => ttl === "5m" || ttl === "1h") ?? "";
}

function promptOf(r) {
  return (r.read ?? 0) + (r.write ?? 0) + (r.fresh ?? 0);
}

function hitOf(r) {
  const total = promptOf(r);
  return total > 0 ? Math.round(((r.read ?? 0) / total) * 100) : 0;
}

// Notes a main-loop request, names the cause when it missed the cache, learns the lifetime, and
// adds what the tokens read from the cache saved. The model comes from the usage, else the request.
function recordRequest(at, usage, model) {
  const cur = {
    at,
    model: usage.model || model || "",
    read: usage.cache_read_input_tokens ?? 0,
    write: usage.cache_creation_input_tokens ?? 0,
    fresh: usage.input_tokens ?? 0,
    cause: null,
  };
  const prev = cache;
  cur.isReported = (Boolean(prev) && prev.isReported !== false) || cur.read > 0 || cur.write > 0;
  const afterCompact = compacted;
  compacted = false;
  // After a compaction the request writes a new cache: read nothing, yet nothing missed.
  if (afterCompact) cur.rebuilt = true;
  if (prev && !afterCompact) {
    const gap = at - prev.at;
    const missed = hitOf(cur) < MISS_SHARE && cur.write > MISS_WRITE;
    // A hit more than 5 minutes after the previous request proves the 1-hour lifetime;
    // a miss within the hour, same model, prompt not shrunk, says 5 minutes.
    if (!missed && cur.read > 0 && gap > TTL["5m"]) seenTtl = "1h";
    else if (missed && gap > TTL["5m"] && gap < TTL["1h"] && cur.model === prev.model && promptOf(cur) >= promptOf(prev)) seenTtl = "5m";
    if (missed) cur.cause = cur.model !== prev.model ? "model" : gap >= ttlMs() ? "lapsed" : "prefix";
  }
  const price = priceOf(cur.model, promptOf(cur));
  if (price) savedUsd += (cur.read * (price.input - price.read)) / 1e6;
  cache = cur;
}

// A model id as the price table names it: lowercase, without a "[1m]"-style suffix, a Vertex
// "@date", a Bedrock "-v1:0", a trailing date or a provider prefix ("anthropic.", "us.anthropic.",
// ".../"). "us.anthropic.claude-sonnet-5-5-20260101-v1:0" → "claude-sonnet-5-5".
export function modelId(model) {
  let id = String(model ?? "").trim().toLowerCase();
  id = id.replace(/\[[^\]]*\]$/, "").replace(/@[^@/]*$/, "").replace(/-v\d+(?::\d+)?$/, "").replace(/-20\d{6}$/, "");
  return id.slice(Math.max(id.lastIndexOf("."), id.lastIndexOf("/")) + 1);
}

// List prices of a model id, for a prompt of that many tokens; null when the table lacks it.
function priceOf(model, tokens = 0) {
  if (cacheEnv.isListPriced === false) return null;
  const id = modelId(model);
  if (!Object.prototype.hasOwnProperty.call(PRICES, id)) return null;
  const price = PRICES[id];
  return price.over && tokens > price.over.at ? price.over : price;
}

function updateCost(sessionCost) {
  cost = costOf(sessionCost);
  isCostWaiting = false;
}

function costOf(sessionCost) {
  if (!sessionCost || sessionCost.hasUnknownPrice || cacheEnv.isListPriced === false) return null;
  return Number.isFinite(sessionCost.usd) ? sessionCost.usd : null;
}

// The session's model; "" when the engine does not say.
async function sessionModel($) {
  try {
    const model = await $.session.model();
    return typeof model === "string" ? model : "";
  } catch {
    return "";
  }
}

// The session's model when it is no longer the one the last request ran on, else null. Both
// readings come from the engine the same way, so only a real switch tells them apart.
function movedModel() {
  if (!cache?.main || !mainNow) return null;
  return modelId(mainNow) !== modelId(cache.main) ? mainNow : null;
}

// Price of a cache write, per million tokens, for the lifetime in use.
function writePrice(price, ttl) {
  return (ttl === TTL["1h"] ? 2 : 1.25) * price.input;
}

// What the environment or the settings set, then what the traffic showed, then Claude Code's rules for the main conversation.
function ttlMs() {
  const configured = configuredTtl();
  if (configured) return TTL[configured];
  if (seenTtl) return TTL[seenTtl];
  if (cacheEnv.enable1h) return TTL["1h"];
  // A Claude subscription within its plan usage gets 1 hour; usage credits or an API key, 5 minutes.
  const plan = limits.list.filter((l) => l.kind === "five_hour" || l.kind === "seven_day");
  return plan.length > 0 && plan.every((l) => l.percentUsed < 100) ? TTL["1h"] : TTL["5m"];
}

// What the cache block shows: { tone, value, detail, urgent, stake, advice, tip }; null when
// caching is off. detail follows the value (in yellow when urgent), stake comes after it, dim;
// advice is for the terminal only (the app puts it in tip, the cache pill's hover card).
function cacheState(now) {
  if (cacheEnv.off) return null;
  if (cacheEnv.isOfficialProvider === false && !configuredTtl()) return null;
  if (compacted) return { tone: "none", value: T.compacted, detail: "", tip: T.tips.compacted };
  if (!cache) return { tone: "none", value: WAITING, detail: "", tip: T.waiting.response, isWaiting: true };
  const left = cache.at + ttlMs() - now;
  const tokens = readings.length > 0 ? readings[readings.length - 1].tokens : promptOf(cache);
  const ttl = ttlMs();
  // In dollars, at list prices, for the context the next message reads: from the cache, and
  // written again once it lapsed. Null for a model missing from PRICES: tokens only.
  // After a model switch the next message runs on the new model: its price, and no cache to read.
  const moved = movedModel();
  const price = priceOf(moved ?? cache.model, tokens);
  const costs = price ? { read: (tokens * price.read) / 1e6, rewrite: (tokens * writePrice(price, ttl)) / 1e6 } : null;
  // Expired: say what the next message writes again, and the way out: from 300k a new thread
  // (it avoids rewriting the whole context at full price), from 100k /compact. In the app the
  // way out goes to the tooltip; the terminal, without one, keeps it on the line.
  if (left <= 0) {
    const rewrite = T.toRewrite(short(tokens));
    const detail = tokens < COMPACT_AT ? "" : costs ? `${rewrite} ${approx(costs.rewrite)}` : rewrite;
    const advice = tokens >= LARGE_CONTEXT ? T.newThread : tokens >= COMPACT_AT ? "/compact" : "";
    const tip = [T.tips.expired(short(tokens), costs && approx(costs.rewrite))];
    if (tokens >= LARGE_CONTEXT) tip.push(T.tips.newThread);
    else if (tokens >= COMPACT_AT) tip.push(T.tips.compact);
    return { tone: "alert", value: T.expired, detail, advice, tip: tip.join("\n") };
  }
  // Model switched while the cache is warm: the same rewrite as an expired cache, at the new
  // model's price, in amber since going back to the model before finds its cache again.
  if (moved) {
    const rewrite = T.toRewrite(short(tokens));
    const detail = tokens < COMPACT_AT ? "" : costs ? `${rewrite} ${approx(costs.rewrite)}` : rewrite;
    const advice = tokens >= LARGE_CONTEXT ? T.newThread : tokens >= COMPACT_AT ? "/compact" : "";
    const tip = [T.tips.moved(modelName(cache.main), modelName(moved), short(tokens), costs && approx(costs.rewrite), clockTime(cache.at + ttl))];
    if (tokens >= LARGE_CONTEXT) tip.push(T.tips.newThread);
    else if (tokens >= COMPACT_AT) tip.push(T.tips.compact);
    return { tone: "fast", value: T.causes.model, detail, advice, tip: tip.join("\n") };
  }
  const share = hitOf(cache);
  // A miss: what writing the cache again cost above a message served by it.
  if (cache.cause) {
    const cause = T.causes[cache.cause];
    const surcharge = price ? ((cache.write ?? 0) * (writePrice(price, ttl) - price.read)) / 1e6 : null;
    const extra = surcharge !== null && surcharge >= 0.01 ? ` · +${T.money(surcharge)}` : "";
    const tip = T.tips.missed(T.percent(share), cause, short(cache.write ?? 0), surcharge !== null && approx(surcharge));
    return { tone: "fast", value: T.percent(share), detail: `${T.missed} · ${cause}${extra}`, tip };
  }
  const time = left < MINUTE ? T.underMinute : duration(left);
  const soon = left < CACHE_SOON;
  const expiry = clockTime(cache.at + ttl);
  // A cache that served the message (90% or more), or one just rebuilt after a compaction,
  // shows its time alone; below, the share first.
  const isShareKnown = cache.isReported !== false;
  const shown = share >= GOOD_HIT || cache.rebuilt || !isShareKnown ? { value: time, detail: "" } : { value: T.percent(share), detail: time };
  // Under 10 minutes: what letting it lapse would cost.
  if (soon) {
    const stake = T.atStake(costs ? T.money(costs.rewrite) : short(tokens));
    const tip = [T.tips.soon(expiry, short(tokens), costs && { read: approx(costs.read), rewrite: approx(costs.rewrite) })];
    return { tone: "fast", ...shown, urgent: true, stake, tip: tip.join("\n") };
  }
  const basis = configuredTtl() ? "configured" : seenTtl !== null ? "observed" : "assumed";
  const tip = [T.tips.warm(expiry, ttl === TTL["1h"], T.tips.basis[basis])];
  if (isShareKnown) tip.push(T.tips.lastRead(T.percent(share), short(cache.read ?? 0)));
  if (costs) {
    tip.push(T.tips.costs(approx(costs.read), approx(costs.rewrite)));
    if (savedUsd >= 0.01) tip.push(T.tips.saved(approx(savedUsd)));
  }
  return { tone: "calm", ...shown, urgent: false, tip: tip.join("\n") };
}

// ---------- Agents ----------

// Every agent $.agent.list() returned last: it names the team's entries.
let listed = [];

function cacheChangeDelay(now) {
  if (!cache || compacted || cacheEnv.off) return null;
  const left = cache.at + ttlMs() - now;
  if (left <= 0) return null;
  const halfMinute = (Math.round(left / MINUTE) - 0.5) * MINUTE;
  const edge = Math.max(...[0, MINUTE, CACHE_SOON, halfMinute].filter((candidate) => candidate >= 0 && candidate <= left));
  return left - edge + 1;
}

function isAgentWatchNeeded() {
  return (
    activityDirty ||
    listed.some((a) => AGENT_AT_WORK.has(a.status)) ||
    Object.values(runs).some((r) => r.to === null && (r.busy > 0 || r.status !== "waiting"))
  );
}

async function wake($) {
  const key = cacheText(cacheState(await $.clock.now()));
  const changed = await refreshAgents($);
  if (key !== cacheKey || changed || activityDirty) {
    cacheKey = key;
    activityDirty = false;
    $.ui.invalidate("ui.render");
  }
}

async function scheduleWake($) {
  if (!ticker) return;
  try {
    const now = await $.clock.now();
    const delays = [cacheChangeDelay(now), isAgentWatchNeeded() ? AGENT_POLL_GAP : null].filter((delay) => delay !== null);
    if (delays.length === 0) return;
    const delay = Math.min(...delays);
    if (wakeTimer && wakeAt <= now + delay) return;
    wakeTimer?.cancel();
    wakeAt = now + delay;
    wakeTimer = $.clock.after(delay, async () => {
      wakeTimer = null;
      await wake($);
      await scheduleWake($);
    });
  } catch {}
}

function cancelWake() {
  wakeTimer?.cancel();
  wakeTimer = null;
  wakeAt = 0;
}

// Reads the subagents running now; true when the list changed.
async function refreshAgents($) {
  let list = [];
  try {
    list = await $.agent.list();
  } catch {
    return false;
  }
  listed = (list ?? []).filter((a) => a && a.id);
  const at = await $.clock.now();
  for (const a of listed) {
    const r = (runs[a.id] ??= { from: at, to: null, busy: 0, ran: false, parentId: a.parentId ?? null, ...baseOf(a.id) });
    r.status = a.status;
    // Running, waiting on its own agents or not yet started: open. Ended and open again (a teammate
    // woken, a finished agent resumed under its id), or first seen idle and now running: a new run.
    if (a.status === "running" || a.status === "waiting" || a.status === "pending") {
      if (r.to !== null || (!r.ran && a.status === "running")) begin(a.id, r, at);
    } else if (r.to === null && !(r.busy > 0 && at - (r.seen ?? at) <= STALLED)) {
      // Idle between turns, or ended (not while one of its requests or tool calls runs):
      // Its last request's end, when one was seen, rather than this reading's time.
      r.to = r.seen !== undefined && r.seen >= r.from ? Math.min(at, r.seen) : at;
      activityDirty = true;
    }
  }
  // The agents the list dropped: ended at their last trace once idle for a minute,
  // not while a request or a tool call runs (but for a stalled one).
  for (const [id, r] of Object.entries(runs)) {
    if (r.to !== null || r.seen === undefined || listed.some((a) => a.id === id)) continue;
    if ((r.busy > 0 ? at - r.seen > STALLED : at - r.seen > IDLE)) {
      r.to = r.seen;
      activityDirty = true;
    }
  }
  const running = listed.filter((a) => a.status === "running").map((a) => ({ id: a.id, type: a.type ?? "", description: a.description ?? "" }));
  const key = running.map((a) => a.id).join(",");
  if (key === agentsKey) return false;
  agentsKey = key;
  agents = running;
  return true;
}

// One subagent request: its tokens, and their cost at list prices (Haiku 5.5's by the request's
// prompt size). Subagents write the 5-minute cache (assumed). A model missing from PRICES counts
// tokens only.
function recordAgentStep(id, at, usage, model, effort) {
  const a = (team[id] ??= { model: "", effort: null, usd: 0, priced: true, input: 0, read: 0, write: 0, output: 0, at, description: "", type: "" });
  const u = { input: usage.input_tokens ?? 0, read: usage.cache_read_input_tokens ?? 0, write: usage.cache_creation_input_tokens ?? 0, output: usage.output_tokens ?? 0 };
  a.model = usage.model || model || a.model;
  if (effort !== undefined && effort !== null) a.effort = effort;
  for (const k of ["input", "read", "write", "output"]) a[k] += u[k];
  const price = priceOf(a.model, u.input + u.read + u.write);
  if (price) a.usd += requestCost(price, u, TTL["5m"]);
  else a.priced = false;
}

// What one request cost: its fresh input, cache reads, cache writes and output.
function requestCost(price, u, ttl) {
  return (u.input * price.input + u.read * price.read + u.write * writePrice(price, ttl) + u.output * OUTPUT * price.input) / 1e6;
}

// The description and type of each agent the list still holds.
function nameTeam() {
  for (const a of listed) {
    const t = team[a.id];
    if (!t) continue;
    if (a.description) t.description = a.description;
    if (a.type) t.type = a.type;
  }
}

// "claude-haiku-5-5" → "Haiku 5.5"; an id it cannot read stays as it is.
function modelName(model) {
  const m = /^claude-([a-z]+)-(\d+(?:-\d+)*)$/.exec(modelId(model));
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, ".")}` : String(model ?? "");
}

// A share of the thread's cost, "> 99%" and "< 1%" at the ends.
function shareOf(usd, total) {
  if (!(total > 0)) return "";
  const pct = (usd / total) * 100;
  return T.percent(pct < 1 ? "< 1" : pct > 99 ? "> 99" : Math.round(pct));
}

// Agents in this thread: those counted and those running that have not answered yet.
function teamSize() {
  const ids = new Set(Object.keys(team));
  for (const a of agents) ids.add(a.id);
  return ids.size;
}

// The agents pill's card: the main thread's share, then each model's agents with their efforts
// and tokens, the agents still running, and what delegating saved against the main thread's model.
function teamTip(now) {
  const list = Object.values(team);
  const lines = [T.team.title(teamSize(), agents.length)];
  const mainModel = cache?.model ?? "";
  // The main thread: the session's cost less its agents' (its own requests are not all seen here).
  if (cost !== null) {
    const mainLabel = T.team.main(modelName(mainModel) || "Claude");
    const mainUsd = Math.max(0, cost - list.reduce((sum, a) => sum + a.usd, 0));
    lines.push(list.every((a) => a.priced) ? T.team.line(mainLabel, approx(mainUsd), shareOf(mainUsd, cost)) : mainLabel);
  }
  const groups = new Map();
  for (const a of list) {
    const g = groups.get(a.model) ?? { n: 0, usd: 0, priced: true, tokens: 0, efforts: new Map() };
    g.n++;
    g.usd += a.usd;
    g.priced &&= a.priced;
    g.tokens += a.input + a.read + a.write + a.output;
    if (a.effort !== null && a.effort !== undefined) {
      const e = T.team.efforts[a.effort] ?? String(a.effort);
      g.efforts.set(e, (g.efforts.get(e) ?? 0) + 1);
    }
    groups.set(a.model, g);
  }
  for (const [model, g] of [...groups].sort((x, y) => y[1].usd - x[1].usd)) {
    const label = T.team.group(modelName(model), g.n);
    lines.push(g.priced ? T.team.line(label, approx(g.usd), cost !== null ? shareOf(g.usd, cost) : "") : label);
    lines.push(T.team.detail([...g.efforts].map(([e, n]) => `${e} ×${n}`).join(" · "), short(g.tokens)));
  }
  const receipt = batchReceipt(now);
  if (teamSize() === 0 && receipt.length === 0) lines.push(T.team.none);
  for (const r of agents) {
    const a = team[r.id];
    lines.push(T.team.running(modelName(a?.model) || r.type, r.description, a && now - a.at >= MINUTE ? duration(now - a.at) : T.underMinute));
    const act = activity[r.id];
    if (act?.text) lines.push(T.team.doing(act.text, act.calls));
  }
  lines.push(...receipt);
  // The same tokens at the main thread's prices, for the agents on a cheaper model.
  const main = priceOf(mainModel, 0);
  if (main) {
    let saved = 0;
    for (const a of list) {
      if (!a.priced || a.model === mainModel) continue;
      const ref = requestCost(main, a, TTL["5m"]);
      if (ref > a.usd) saved += ref - a.usd;
    }
    if (saved >= 0.01) lines.push(T.team.saved(approx(saved), modelName(mainModel)));
  }
  return lines.join("\n");
}

// An agent's activity (a request or a tool call starts, +1, or ends, -1): its last trace, the
// only one for the agents no list names; active again, it reopens. Only listed agents count: a
// workflow's and the engine's own forks (compaction, memory) are not listed, and no other event
// tells them apart.
function touch(id, at, step) {
  const r = runs[id];
  if (!r) return;
  // A request or a tool call starting in an ended run, or in one never seen running: a new run.
  if (step > 0 && (r.to !== null || !r.ran)) begin(id, r, at);
  r.seen = at;
  r.busy = Math.max(0, (r.busy ?? 0) + step);
}

// A run (re)starting at `at`. An ended one that ran stays in its batch as it was, with the tool
// calls and the cost of that run alone; the new one counts from here.
function begin(id, r, at) {
  if (r.ran && r.to !== null) {
    past.push({ id, from: r.from, to: r.to, ran: true, parentId: r.parentId, calls: callsOf(id) - (r.callsAt ?? 0), usd: usdOf(id) - (r.usdAt ?? 0), priced: team[id]?.priced !== false });
    // A long session's wakes: the oldest runs go, the recent batches stay.
    if (past.length > 500) past.shift();
  }
  Object.assign(r, { from: at, to: null, seen: at, ran: true, ...baseOf(id) });
}

// Where a run's tool calls and cost start: the agent's totals so far.
function baseOf(id) {
  return { callsAt: callsOf(id), usdAt: usdOf(id) };
}
const callsOf = (id) => activity[id]?.calls ?? 0;
const usdOf = (id) => team[id]?.usd ?? 0;

// The batches of agents seen running, oldest first: a start more than BATCH_GAP after
// everything before it had ended opens a new one. After agentpane's latestBatch (MIT).
export function batchesOf(all, gap = BATCH_GAP) {
  const ran = all.filter((r) => r.ran).sort((x, y) => x.from - y.from);
  const out = [];
  let reach = -Infinity;
  for (const r of ran) {
    if (r.from > reach + gap || out.length === 0) out.push([]);
    out[out.length - 1].push(r);
    reach = Math.max(reach, r.to === null ? Infinity : r.to);
  }
  return out;
}

// The last batch of two or more that has ended, on two lines: agents, wall time and cost, then
// how much ran side by side (an agent's subagents run inside its own time) and the tool calls.
// After agentpane's batchReceipt (MIT); the cost is this mod's.
function batchReceipt(now) {
  const current = Object.entries(runs).map(([id, r]) => ({ id, ...r, calls: callsOf(id) - (r.callsAt ?? 0), usd: usdOf(id) - (r.usdAt ?? 0), priced: team[id]?.priced !== false }));
  // An open run with nothing in flight and no trace for STALLED (a teammate whose pane died, an agent
  // waiting on a plan) would keep its batch, and every later one, open for good: left out.
  const all = [...past, ...current].filter((r) => r.to !== null || r.busy > 0 || r.status === "waiting" || now - (r.seen ?? r.from) <= STALLED);
  const batch = batchesOf(all).filter((b) => new Set(b.map((r) => r.id)).size >= 2 && b.every((r) => r.to !== null)).pop();
  if (!batch) return [];
  const wall = Math.max(...batch.map((r) => r.to)) - Math.min(...batch.map((r) => r.from));
  // Seen only once, running then ended at the same reading: no time to tell.
  if (wall < 1000) return [];
  const ids = new Set(batch.map((r) => r.id));
  const work = batch.filter((r) => !ids.has(r.parentId)).reduce((n, r) => n + r.to - r.from, 0);
  const calls = batch.reduce((n, r) => n + r.calls, 0);
  const usd = batch.reduce((n, r) => n + r.usd, 0);
  // An agent on a model without a price: no cost rather than a partial one.
  const priced = batch.every((r) => r.priced);
  const together = wall > 0 ? work / wall : 1;
  const how = T.team.batchHow(together >= 1.2 ? together : 0, calls);
  return [T.team.batch(ids.size, span(wall), priced && usd > 0 ? approx(usd) : ""), ...(how ? [`  ${how}`] : [])];
}

// "40 s", "1 min 42", then the band's own durations.
function span(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} ${T.second}`;
  if (s < 3600) return `${Math.floor(s / 60)} ${T.minute}${s % 60 ? ` ${String(s % 60).padStart(2, "0")}` : ""}`;
  return duration(ms);
}

// A tool's name as the card writes it, cut to fit its line: "Bash", "Read", "github:list_issues".
// Never its arguments. After agentpane's toolParts (MIT).
export function toolText(tool) {
  let name = String(tool ?? "");
  if (name.startsWith("mcp__")) {
    // "mcp__github__list_issues" → "github:list_issues"; a connector's id (a UUID) says nothing, its
    // tool alone; a long server name is shortened before the tool's.
    const [server = "", ...parts] = name.slice(5).split("__");
    const action = parts.join(":");
    const room = 24 - [...action].length - 1;
    name = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(server) || !server ? action : room >= 4 ? `${fit(server, room)}:${action}` : action;
  }
  return fit(name, 24);
}

// The text cut to n characters, never halfway through an emoji, "…" last.
function fit(text, n) {
  const c = [...text];
  return c.length > n ? `${c.slice(0, n - 1).join("")}…` : text;
}

// Known token shapes, wherever they appear (the list of the garde-fous mod).
const KNOWN_TOKENS = [
  /\bsk-ant-[A-Za-z0-9_-]{20,}/g,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g,
  /\b(?:sk|rk|pk)_live_[A-Za-z0-9]{16,}/g,
  /\b(?:sk|rk)_test_[A-Za-z0-9]{16,}/g,
  /\bwhsec_[A-Za-z0-9]{16,}/g,
  /\bre_[A-Za-z0-9_]{20,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bya29\.[0-9A-Za-z_-]{20,}/g,
  /\bshp(?:at|ss|ca|pa)_[A-Fa-f0-9]{24,}/g,
  /\b(?:secret|ntn)_[A-Za-z0-9]{30,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\bdop_v1_[a-f0-9]{40,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

// The cache block as the terminal writes it: "cache 8 min · $2.32 at stake".
function cacheText(state) {
  return state ? [`${T.cache} ${state.value}`, state.detail, state.stake, state.advice].filter(Boolean).join(" · ") : "";
}

// ---------- Blocks ----------

function icon(Svg, key, name, color, alt, size = ICON_SIZE) {
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">${ICONS[name](color)}</svg>`;
  return Svg({ key, source, alt, width: size, height: size });
}

function divider(Text, key) {
  return Text({ key, dimColor: true, children: SEP });
}

const WAITING = "—";

function waitingValue(Text) {
  return Text({ key: "v", dimColor: true, children: WAITING });
}

function gaugeBlock({ Box, Text, Svg }, mode, g, solo = false) {
  // The bar carries the color; the text stays in the theme's color, readable everywhere.
  const color = ICON_COLORS[g.kind] ?? ICON_COLORS.spend_limit;
  const key = "gauge-" + g.label;
  const tint = TINTS[g.kind] ?? TINTS.spend_limit;
  const parts = [];
  if (mode === "svg") parts.push(icon(Svg, "k", LIMIT_ICONS[g.kind] ?? (g.kind.startsWith("window_") ? "gauge" : "coin"), color, T.icons[g.kind] ?? g.label));
  parts.push(Text({ key: "l", children: g.label }));
  if (g.isWaiting) return { key, tint, parts: [...parts, waitingValue(Text)], tip: T.waiting.reading };
  if (mode === "svg" && Svg) parts.push(Svg({ key: "g", source: svgGauge(g, solo ? GAUGE.solo : GAUGE.width), alt: T.gaugeAlt(g.label, g.value), width: solo ? GAUGE.solo : GAUGE.width, height: GAUGE.height }));
  if (mode === "text") parts.push(textGauge(Box, Text, g));
  parts.push(Text(g.tone === "alert" ? { key: "v", bold: true, color: TONES.alert.text, children: g.value } : { key: "v", bold: true, children: g.value }));
  // Terminal too narrow: the detail goes with the bar, leaving the label and the percentage.
  // In the app the run-out warning takes the reset countdown's place: it is the date that
  // matters, and the reset stays in the hover card.
  // Without a 5-hour window (a plan with the weekly limit alone), the week's pill says where
  // the week ends at this pace; the countdown goes to the hover card.
  const end = solo && g.end && !g.out ? T.weekEnd(T.percent(g.end.end), T.weekdays[new Date(g.resetMs).getDay()]) : "";
  if (end && mode === "svg") {
    parts.push(divider(Text, "s"), icon(Svg, "i", "flag", color, T.icons.weekEnd, SMALL_ICON), Text({ key: "e", dimColor: true, children: end }));
  } else if (g.when && mode === "svg" && !g.out) {
    parts.push(divider(Text, "s"), icon(Svg, "i", "clockBack", color, T.icons.reset, SMALL_ICON), Text({ key: "d", dimColor: true, children: g.when }));
  }
  else if (g.when && mode === "text") parts.push(Text({ key: "d", dimColor: true, children: end ? `· ${g.when} ${end}` : `· ${g.when}` }));
  // The 7-day limit running out before the reset: amber, red within a day.
  // Not when the line is too narrow for details: the warning would make it wrap.
  if (g.out && mode !== "none") {
    const color = g.out.left <= OUT_ALERT ? TONES.alert.text : TONES.fast.text;
    const warning = mode === "svg" ? T.runOutShort(dayPartOf(g.out.at, true)) : T.runOut(dayPartOf(g.out.at));
    parts.push(divider(Text, "o"), Text({ key: "w", bold: true, color, children: warning }));
  }
  const tipLines = g.out ? [T.runOutTip(momentOf(g.out.at)), recentLine(g.out.recent)] : end ? [T.weekEndTip(T.percent(g.end.end))] : [];
  if (workWeek && g.kind === "seven_day") tipLines.push(T.workWeek);
  return {
    key,
    tint,
    parts,
    tip: tipLines.filter(Boolean).join("\n"),
    tipFooter: resetFooterOf(g),
  };
}

function resetFooterOf(g) {
  return g.resetAt ? T.resetsAt(g.resetAt, g.when) : "";
}

// What a day may use of the 7-day limit until its reset: what is left over the days left.
function dayBudget(g) {
  return (100 - bound(g.used)) / Math.max(counted(g.resetMs - g.left, g.resetMs) / DAY, 1);
}

// The pill that takes the 5-hour window's place on a plan with the weekly limit alone.
function dayBlock({ Text, Svg }, mode, g) {
  const parts = [];
  if (mode === "svg") parts.push(icon(Svg, "i", "day", ICON_COLORS.five_hour, T.icons.day));
  if (g.isWaiting) return { key: "day", tint: TINTS.five_hour, parts: [...parts, waitingValue(Text)], tip: T.waiting.reading };
  const value = T.share(dayBudget(g));
  if (mode === "svg") parts.push(Text({ key: "v", bold: true, children: value }), Text({ key: "d", dimColor: true, children: T.perDay }));
  else parts.push(Text({ key: "v", children: T.perDayShort(value) }));
  const tip = [T.dayTips.budget(T.percent(Math.round(100 - bound(g.used))), value)];
  if (g.today !== null) tip.push(T.dayTips.today(T.share(g.today)));
  if (workWeek) tip.push(T.workWeek);
  const hasCard = mode === "svg";
  return { key: "day", tint: TINTS.five_hour, parts, tip: hasCard ? tip.join("\n") : "", tipFooter: hasCard ? resetFooterOf(g) : "" };
}

// The weekly limit of a plan without a 5-hour window: the gauge the day pill reads. The terminal
// drops the day once nothing is left; the app keeps the pill in its place.
// A 5-hour window that already reset still says the plan has one: read from the account's
// limits, not from the gauges drawn.
function soloWeek(gauges, desktop) {
  if (hasFiveHour()) return null;
  const g = gauges.find((g) => g.kind === "seven_day");
  if (!g || g.left === null) return null;
  return desktop || (g.left > 0 && g.used < 100) ? g : null;
}

function hasFiveHour() {
  return limits.list.some((limit) => limit.kind === "five_hour");
}

function balanceBlock({ Text, Svg }, mode, balance, isWaiting) {
  const parts = [];
  if (mode === "svg") parts.push(icon(Svg, "i", "coin", ICON_COLORS.spend_limit, T.icons.balance));
  parts.push(isWaiting ? waitingValue(Text) : Text({ key: "v", bold: true, children: T.balanceLeft(balance) }));
  return { key: "balance", tint: TINTS.spend_limit, parts, tip: isWaiting ? T.waiting.reading : "" };
}

function contextBlock({ Box, Text, Svg }, desktop) {
  const cur = readings[readings.length - 1];
  if (!hasContext()) {
    return { key: "context", tint: TINTS.context, parts: [weatherIcon(Svg, "clear", T.icons.context), waitingValue(Text)], tip: T.waiting.response };
  }
  const f = forecastFor(cur.percent);
  const title = T.contextAlt(T.weather[f.id], T.percent(cur.percent), short(cur.window));
  const parts = [desktop ? weatherIcon(Svg, f.id, title) : Text({ key: "icon", color: f.color, bold: true, children: f.icon }), Text({ key: "tokens", bold: true, children: short(cur.tokens) })];
  // A single reading draws no trend: the bars wait for the second turn.
  if (readings.length >= 2) {
    if (desktop) {
      parts.push(divider(Text, "s"));
      parts.push(Svg({ key: "spark", source: barsSvg(SPARK_COLORS[f.color] ?? SPARK_COLORS.blue), alt: T.turnsAlt(turnDeltas().length), width: barsWidth(turnDeltas().length), height: SPARK.height }));
    } else {
      parts.push(Box({ key: "spark", flexDirection: "row", children: chartText(Text, f.color) }));
    }
    const trend = trendWord();
    if (trend) parts.push(Text({ key: "d", dimColor: true, children: trend }));
  }
  return { key: "context", tint: TINTS.context, parts, tip: title };
}

function costBlock({ Text, Svg }, desktop) {
  const promptShare = lastPromptText();
  const totalIcon = desktop ? [icon(Svg, "i", "coin", ICON_COLORS.cost, T.icons.cost)] : [];
  if (desktop && isCostWaiting) return { key: "cost", tint: TINTS.cost, parts: [...totalIcon, waitingValue(Text)], tip: T.waiting.response };
  if (cost !== null && (desktop || cost >= COST_MIN)) {
    if (!desktop) {
      const parts = [Text({ key: "v", bold: true, children: T.cost(cost) })];
      if (promptShare) parts.push(Text({ key: "d", dimColor: true, children: `(${promptShare})` }));
      return { key: "cost", tint: TINTS.cost, parts };
    }
    // The app's pill keeps the total in whole dollars; the cents and the last prompt go to the card.
    const parts = [...totalIcon, Text({ key: "v", bold: true, children: T.costWhole(cost) })];
    const isPlan = limits.list.some((limit) => limit.kind === "five_hour" || limit.kind === "seven_day");
    const tip = [T.costTips.total(cost < COST_MIN ? T.costWhole(cost) : T.cost(cost)), isPlan ? T.costTips.plan : T.costTips.api];
    if (promptShare) tip.push(T.costTips.last(promptShare));
    return { key: "cost", tint: TINTS.cost, parts, tip: tip.join("\n") };
  }
  if (!promptShare && !(desktop && hasFiveHour())) return null;
  const parts = desktop ? [icon(Svg, "i", "prompt", ICON_COLORS.cost, T.icons.lastPrompt)] : [];
  if (!promptShare && lastPrompt5h === null) return { key: "cost", tint: TINTS.cost, parts: [...parts, waitingValue(Text)], tip: T.waiting.response };
  parts.push(Text({ key: "v", bold: true, children: promptShare || T.lastPrompt5h(lastPrompt5h) }));
  return { key: "cost", tint: TINTS.cost, parts };
}

function cacheBlock({ Text, Svg }, mode, state) {
  const parts = [];
  if (mode === "svg") {
    const color = ICON_COLORS[state.tone] ?? ICON_COLORS.calm;
    parts.push(icon(Svg, "i", "clockFace", color, T.icons.cache));
  }
  // In the app the clock face says "cache"; the terminal keeps the word.
  if (mode !== "svg") parts.push(Text({ key: "l", children: T.cache }));
  // A miss in yellow, an expired cache in red; while the time runs short, the time carries the color.
  const valueColor =
    state.tone === "alert" ? TONES.alert.text : state.tone === "fast" && (!state.urgent || !state.detail) ? TONES.fast.text : undefined;
  parts.push(Text(state.tone === "none" ? { key: "v", dimColor: true, children: state.value } : { key: "v", bold: true, ...(valueColor ? { color: valueColor } : {}), children: state.value }));
  // After the value: the urgent detail in yellow, then the rest dim (the stake, and in the
  // terminal the advice the app keeps for the tooltip).
  if (mode !== "none") {
    const lead = state.urgent ? state.detail : "";
    const rest = [state.urgent ? "" : state.detail, state.stake, mode === "text" ? state.advice : ""].filter(Boolean).join(" · ");
    if (mode === "svg" && (lead || rest)) parts.push(divider(Text, "s"));
    if (lead) parts.push(Text({ key: "d", bold: true, color: TONES.fast.text, children: mode === "svg" ? lead : `· ${lead}` }));
    if (rest) parts.push(Text({ key: "e", dimColor: true, children: mode === "svg" && !lead ? rest : `· ${rest}` }));
  }
  const tint = TINTS[state.tone] ?? TINTS.calm;
  // Hover the pill for the expiry time, the share read, the costs and the advice.
  return { key: "cache", tint, parts, tip: state.tip ?? "" };
}

// ---------- Limits: gauges ----------

// Character bar: solid up to the share used; the gap with elapsed time in thick dashes ╍,
// in the bar's color when using faster than time, grey otherwise.
function textGauge(Box, Text, g) {
  const used = Math.round((g.used / 100) * TEXT_CELLS);
  const time = g.elapsed === null ? used : Math.round((g.elapsed / 100) * TEXT_CELLS);
  const color = TONES[g.tone].text;
  const cell = (i) => {
    const key = "c" + i;
    if (i < Math.min(used, time)) return Text({ key, color, children: "━" });
    if (i < used) return Text({ key, color, children: "╍" });
    if (i < time) return Text({ key, dimColor: true, children: "╍" });
    return Text({ key, dimColor: true, children: "─" });
  };
  // Cells side by side, without the block's spacing between them.
  return Box({ key: "bar", flexDirection: "row", children: Array.from({ length: TEXT_CELLS }, (_, i) => cell(i)) });
}

// Drawn gauge: solid bar up to the share used; the gap with elapsed time is hatched,
// grey after the bar (margin left) or in the bar's color (ahead of time).
function svgGauge(g, width = GAUGE.width) {
  const { height } = GAUGE;
  const radius = height / 2;
  const used = (bound(g.used) / 100) * width;
  const time = g.elapsed === null ? used : (g.elapsed / 100) * width;
  const color = TONES[g.tone].svg;
  const id = "tw" + String(g.label).replace(/[^a-z0-9]/gi, "");
  const stripes = (name, back, backOpacity, line) =>
    `<pattern id="${name}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<rect width="4" height="4" fill="${back}" fill-opacity="${backOpacity}"/><rect width="1.6" height="4" fill="${line}"/></pattern>`;
  const defs =
    `<defs>${stripes(id + "m", HATCH.back, 1, HATCH.line)}${stripes(id + "a", color, 0.35, color)}` +
    `<clipPath id="${id}t"><rect width="${width}" height="${height}" rx="${radius}"/></clipPath>` +
    `<clipPath id="${id}b"><rect width="${used.toFixed(1)}" height="${height}" rx="${radius}"/></clipPath></defs>`;
  let body = `<rect width="${width}" height="${height}" fill="${TRACK}"/>`;
  if (time > used) body += `<rect width="${time.toFixed(1)}" height="${height}" fill="url(#${id}m)"/>`;
  body += `<g clip-path="url(#${id}b)"><rect width="${Math.min(used, time).toFixed(1)}" height="${height}" fill="${color}"/>`;
  if (used > time) body += `<rect x="${time.toFixed(1)}" width="${(used - time).toFixed(1)}" height="${height}" fill="url(#${id}a)"/>`;
  body += `</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs}<g clip-path="url(#${id}t)">${body}</g></svg>`;
}

// ---------- Line ----------

function drawLine(elements, surface, columns, now) {
  const { Box, Text, Svg } = elements;
  const desktop = surface === "desktop" && !!Svg;
  // A window that already reset has no valid reading: a dash in the app, hidden in the terminal,
  // until the next one. The same goes for every figure not measured yet.
  const isCodexbarStale = Boolean(codexbarSource) && now - limits.at > codexbarSource.staleAfter;
  const gauges = limits.list
    .map((limit) => ({ ...gaugeOf(limit, now), isWaiting: isCodexbarStale || Date.parse(limit.resetsAt ?? "") <= now }))
    .filter((g) => desktop || !g.isWaiting);
  const balance = isCodexbarStale && !desktop ? "" : (limits.balance ?? "");
  const cacheFound = cacheState(now);
  const cacheNow = desktop || !cacheFound?.isWaiting ? cacheFound : null;
  // Drawn bars in the app; in the terminal, characters when the line fits, otherwise no bar or detail.
  let mode = "svg";
  if (!desktop) mode = textWidth(gauges, cacheNow, balance) <= columns - RESERVED_COLUMNS ? "text" : "none";

  const blocks = [];
  const solo = soloWeek(gauges, desktop);
  for (const g of gauges) {
    if (g === solo && mode !== "none") blocks.push(dayBlock(elements, mode, g));
    blocks.push(gaugeBlock(elements, mode, g, g === solo));
  }
  if (balance) blocks.push(balanceBlock(elements, mode, balance, isCodexbarStale));
  if (desktop || hasContext()) blocks.push(contextBlock(elements, desktop));
  if (cacheNow) blocks.push(cacheBlock(elements, mode, cacheNow));
  // The speed and the cost go first when the terminal is short of room.
  if ((desktop || speed) && mode !== "none") blocks.push(speedBlock(elements, mode));
  const costNow = mode === "none" ? null : costBlock(elements, desktop);
  if (costNow) blocks.push(costNow);
  // Agents last. In the app the pill stays, its card splitting the cost by model and effort; in
  // the terminal the count shows once the thread has run one.
  const crew = teamSize();
  if (desktop || crew > 0) {
    const parts = [];
    if (desktop) parts.push(icon(Svg, "i", "agents", ICON_COLORS.agents, T.icons.agents));
    parts.push(Text({ key: "v", bold: true, children: agentsText(crew, desktop) }));
    blocks.push({ key: "agents", tint: TINTS.agents, parts, tip: desktop ? teamTip(now) : "" });
  }

  if (blocks.length === 0) return null;
  const row = (b) => ({ key: b.key, flexDirection: "row", columnGap: 1, alignItems: "center", children: b.parts });
  if (desktop) {
    // Pills: tinted, outlined, side by side. The app rounds a Box only through its border, and
    // a border brings a padding that made the band taller than the prompt box: paddingY, set
    // after it, takes the vertical part back.
    // A pill never shrinks: squeezed, the app broke "24 %" over two lines.
    // A keyed pill is a hover scope: its card shows while the pointer is over it.
    const pills = blocks.map((b) =>
      Box({
        ...row(b),
        children: b.tip || b.tipFooter ? [...b.parts, hoverCard(Box, Text, b.tip, b.tipFooter)] : b.parts,
        flexShrink: 0,
        paddingX: 1,
        paddingY: 0,
        borderStyle: "round",
        borderColor: b.tint[1],
        backgroundColor: b.tint[0],
      }),
    );
    // A narrow window wraps the pills onto a second line instead of clipping the last ones (#2).
    return Box({ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 1, rowGap: 1, paddingX: 1, children: pills });
  }
  const children = [];
  blocks.forEach((b, i) => {
    if (i > 0) children.push(Box({ key: "sep-" + i, paddingX: 1, children: [Text({ dimColor: true, children: SEP })] }));
    children.push(Box(row(b)));
  });
  return Box({ flexDirection: "row", alignItems: "center", paddingX: 1, children });
}

// Width of the terminal line in characters, with the bars and details.
function textWidth(gauges, cacheNow, balance) {
  let width = 0;
  let blocks = 0;
  if (hasContext()) {
    const cur = readings[readings.length - 1];
    width += 2 + short(cur.tokens).length;
    if (readings.length >= 2) width += 1 + turnDeltas().length + 1 + trendWord().length;
    blocks++;
  }
  for (const g of gauges) width += g.label.length + 1 + TEXT_CELLS + 1 + g.value.length + (g.when ? 3 + g.when.length : 0) + (g.out ? 3 + T.runOut(dayPartOf(g.out.at)).length : 0);
  blocks += gauges.length;
  if (balance) {
    width += T.balanceLeft(balance).length;
    blocks++;
  }
  const solo = soloWeek(gauges);
  if (solo) {
    width += T.perDayShort(T.share(dayBudget(solo))).length;
    if (solo.end && !solo.out) width += 1 + T.weekEnd(T.percent(solo.end.end), T.weekdays[new Date(solo.resetMs).getDay()]).length;
    blocks++;
  }
  if (cacheNow) {
    width += cacheText(cacheNow).length;
    blocks++;
  }
  if (speed) {
    width += speedText(speed).length;
    blocks++;
  }
  const promptShare = lastPromptText();
  if (cost !== null && cost >= COST_MIN) {
    width += T.cost(cost).length + (promptShare ? 3 + promptShare.length : 0);
    blocks++;
  } else if (promptShare) {
    width += promptShare.length;
    blocks++;
  }
  if (teamSize() > 0) {
    width += agentsText(teamSize(), false).length;
    blocks++;
  }
  return width + 3 * Math.max(0, blocks - 1) + 2;
}

// The agents pill: "2 running · 7" while some run; otherwise "7" in the app, "7 agents" in the terminal.
function agentsText(n, desktop) {
  if (agents.length > 0) return T.agentsRunning(agents.length, n);
  return desktop ? String(n) : T.agents(n);
}

// True for a tree with nothing to show: nothing, empty text, or nested empty boxes and texts.
function isBlank(node) {
  if (node == null || node === false || node === "") return true;
  if (Array.isArray(node)) return node.every(isBlank);
  if (typeof node === "string") return node.trim() === "";
  // An element carries its children beside its props, not inside them.
  if (typeof node === "object" && (node.type === "Box" || node.type === "Text")) return isBlank(node.children ?? node.props?.children);
  return false;
}

// "+1,07 $ · +2 % 5h": what the last prompt cost, in dollars and in points of the 5-hour limit.
function lastPromptText() {
  const parts = [];
  if (lastPrompt !== null && lastPrompt >= 0.005) parts.push(T.lastPrompt(lastPrompt));
  if (lastPrompt5h !== null && lastPrompt5h >= 0.1) parts.push(T.lastPrompt5h(lastPrompt5h));
  return parts.join(" · ");
}


// ---------- GO pill ----------

// The approvals the last answer of the main thread proposes, in order: quoted phrases that
// start with "GO" (« GO push 3.17 », “GO deploy”, "GO merge", `GO commit`). One click on the
// pill's OK sends them all back as the person's own message, each quoted, so the thread records
// exactly what was approved. Nothing is sent without that click.
let gos = [];
let goOn = true;

// French quotes take "Go" too; the others want "GO" in capitals, so `go test` stays code.
const GO_QUOTES = [
  ["«", "»", "gi"],
  ["“", "”", "g"],
  ['"', '"', "g"],
  ["`", "`", "g"],
];

export function goList(answer) {
  const text = String(answer ?? "");
  const found = [];
  for (const [open, close, flags] of GO_QUOTES) {
    const pattern = new RegExp(`${open}[\\s\\u00a0\\u202f]*(GO\\b[^${open}${close}\\n]*?)[\\s\\u00a0\\u202f]*${close}`, flags);
    for (const m of text.matchAll(pattern)) found.push({ at: m.index, go: m[1].replace(/\s+/g, " ").trim() });
  }
  found.sort((a, b) => a.at - b.at);
  const seen = new Set();
  const list = [];
  for (const { go } of found) {
    if (go.length > 3 && !seen.has(go.toLowerCase())) {
      seen.add(go.toLowerCase());
      list.push(go);
    }
  }
  return list;
}

export function goMessage(list) {
  return T.go.message(list.map(T.go.quote));
}

// A double check, in the green of the 5-hour gauge.
const GO_TINT = ["rgba(63,166,107,0.13)", "rgba(63,166,107,0.32)"];
const GO_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><g fill="none" stroke="#3a9a62" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8.5l2.8 2.8L10 5.5"/><path d="M7.5 11.3L13.5 5"/></g></svg>`;

function goPill($, e) {
  const { Box, Text, Button, Svg } = $.ui.resolve(e);
  const list = gos.slice();
  const count = String(list.length);
  const onPress = async () => {
    if (gos.length === 0) return;
    gos = [];
    $.ui.invalidate("ui.render");
    await $.prompt.submit({ text: goMessage(list), asUser: true });
  };
  if (e.surface !== "desktop") return Button({ key: "go-all", label: `✓✓ ${count} GO`, onPress });
  // The count in bold like the other pills' values. Only a Button takes a press, and the app's
  // own button draws its label in its own style: the click sits on a small OK. A thin space
  // keeps the hovered button off the count.
  const card = [...list.map(T.go.quote), T.go.click];
  return Box({
    key: "go-pill",
    flexDirection: "row",
    alignItems: "center",
    columnGap: 1,
    flexShrink: 0,
    paddingX: 1,
    paddingY: 0,
    borderStyle: "round",
    borderColor: GO_TINT[1],
    backgroundColor: GO_TINT[0],
    children: [
      Svg({ key: "i", source: GO_ICON, alt: T.go.alt, width: 16, height: 16 }),
      Box({ key: "go", flexDirection: "row", alignItems: "center", columnGap: 0, children: [Text({ key: "n", bold: true, children: count + "\u2009" }), Button({ key: "go-all", label: "OK", plain: true, onPress })] }),
      hoverCard(Box, Text, card.join("\n")),
    ],
  });
}

// The band's row of pills: the first Box laid out as a wrapping row.
function addToRow(node, pill) {
  if (!node || typeof node !== "object") return null;
  const props = node.props ?? {};
  if (node.type === "Box" && props.flexDirection === "row" && props.flexWrap === "wrap") {
    return { ...node, children: [...(node.children ?? []), pill] };
  }
  const children = node.children ?? [];
  for (let i = 0; i < children.length; i++) {
    const next = addToRow(children[i], pill);
    if (next) return { ...node, children: [...children.slice(0, i), next, ...children.slice(i + 1)] };
  }
  return null;
}

// A new request of the main thread to the model: the previous proposal no longer stands.
function goStep($, e) {
  if (e.agentId || gos.length === 0) return;
  gos = [];
  $.ui.invalidate("ui.render");
}

// The main thread's final answer: its GOs.
function goAnswer($, e) {
  if (e.agentId || !goOn) return;
  gos = e.reason === "answer" ? goList(e.answer) : [];
  $.ui.invalidate("ui.render");
}

// The band, with the pill at the end of its row; without a band, a row of its own.
// (The app stacks each mod's drawing: another mod cannot put a pill in this row.)
function withGoPill($, e, drawn) {
  const props = e.props ?? e;
  if (!goOn || gos.length === 0 || props.hasSurvey) return drawn;
  const pill = goPill($, e);
  const joined = addToRow(drawn, pill);
  if (joined) return joined;
  const { Box } = $.ui.resolve(e);
  const own = Box({ flexDirection: "row", flexWrap: "wrap", alignItems: "center", paddingX: 1, children: [pill] });
  return isBlank(drawn) ? own : Box({ flexDirection: "column", children: [own, drawn] });
}

// ---------- Weather: readings and drawing (Token Weather) ----------

function pushReading(context) {
  if (!context || !context.window) return;
  const tokens = context.tokens ?? 0;
  const percent = Math.round(context.percent ?? (tokens / context.window) * 100);
  // The start reading is 0 before the first answer: drop it as soon as a real one arrives.
  readings = readings.filter((r) => r.tokens > 0);
  // A reopened session reads the same context again: no duplicate reading, so no false empty bar.
  const last = readings[readings.length - 1];
  if (last && last.tokens === tokens && tokens > 0) return;
  readings.push({ tokens, window: context.window, percent });
  if (readings.length > HISTORY) readings = readings.slice(-HISTORY);
}

function hasContext() {
  return readings.length > 0 && readings[readings.length - 1].tokens > 0;
}

function forecastFor(percent) {
  return FORECAST.find((band) => percent < band.upTo) ?? FORECAST[FORECAST.length - 1];
}

// Tokens added by each recent prompt (at most TURN_BARS), oldest first.
// A compaction lowers the context: that prompt counts as 0.
function turnDeltas() {
  const deltas = [];
  for (let i = 1; i < readings.length; i++) deltas.push(Math.max(0, readings[i].tokens - readings[i - 1].tokens));
  return deltas.slice(-TURN_BARS);
}

// Height relative to the heaviest prompt shown: the prompt that cost the most fills the height.
function barLevels() {
  const deltas = turnDeltas();
  const top = Math.max(...deltas, 1);
  return deltas.map((d) => d / top);
}

// Terminal: one character per prompt, earlier ones grey, the current one in the weather's tint.
function chartText(Text, color) {
  const glyphs = barLevels().map((level) => BARS[Math.round(level * (BARS.length - 1))]);
  const last = glyphs.pop();
  const parts = [];
  if (glyphs.length > 0) parts.push(Text({ key: "past", dimColor: true, children: glyphs.join("") }));
  parts.push(Text({ key: "now", color, children: last }));
  return parts;
}

// Just wide enough for n bars.
function barsWidth(n) {
  return Math.max(1, n) * SPARK.bar + Math.max(0, n - 1) * SPARK.gap;
}

// App: rounded bars, the most recent in color; a prompt at 0 keeps a line on the floor.
function barsSvg(color) {
  const { height, bar, gap } = SPARK;
  const levels = barLevels();
  const width = barsWidth(levels.length);
  const x0 = 0;
  const rects = levels.map((level, i) => {
    const h = Math.max(1, level * height);
    const fill = i === levels.length - 1 ? color : PAST_BAR;
    return `<rect x="${(x0 + i * (bar + gap)).toFixed(1)}" y="${(height - h).toFixed(1)}" width="${bar}" height="${h.toFixed(1)}" rx="1.5" fill="${fill}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${rects.join("")}</svg>`;
}

function trendWord() {
  if (readings.length < 2) return "";
  const delta = readings[readings.length - 1].tokens - readings[readings.length - 2].tokens;
  if (delta > 0) return `▲ +${short(delta)}`;
  if (delta < 0) return `▼ −${short(-delta)}`;
  return "=";
}

// 1M, 1.2M, 107k, 98.3k, 950: one decimal only when it matters.
function short(n) {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}k`;
  return String(n);
}
