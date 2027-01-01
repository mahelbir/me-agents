import {spawnSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {parseArgs, styleText} from 'node:util';
import {normalizePath} from './storage.mjs';

export function runCommand(command, args, {input, interactive = false, discardOutput = false, env = process.env, check = true} = {}) {
  const outputMode = discardOutput ? 'ignore' : 'pipe';
  const execution = spawnSync(command, args, {
    encoding: 'utf8', env, input, maxBuffer: 32 * 1024 * 1024,
    stdio: interactive ? 'inherit' : [input == null ? 'ignore' : 'pipe', outputMode, outputMode],
  });
  if (execution.error) throw execution.error;
  if (check && execution.status !== 0) {
    throw new Error(`${command} failed (${execution.status ?? execution.signal}). ${execution.stderr?.trim() ?? ''}`);
  }
  return execution;
}

export async function runCli(main, args = process.argv.slice(2)) {
  try {
    await main(args);
  } catch (error) {
    console.error(styleText('red', 'Error', {stream: process.stderr}), error.message);
    process.exitCode = 1;
  }
}

export function runDirect(moduleUrl, main) {
  if (process.argv[1] && normalizePath(realpathSync(process.argv[1])) === normalizePath(fileURLToPath(moduleUrl))) {
    return runCli(main);
  }
}

export function showUsage(args, usage, minimum, maximum = minimum) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: ' + usage);
    return true;
  }
  if (args.length < minimum || args.length > maximum) throw new Error('Usage: ' + usage);
  return false;
}

export async function question(label, hidden = false) {
  if (!process.stdin.isTTY) throw new Error(`A terminal is required for ${label}`);
  const output = hidden ? new Writable({write(chunk, encoding, done) { done(); }}) : process.stderr;
  const terminal = createInterface({input: process.stdin, output, terminal: true, historySize: 0});
  const controller = new AbortController();
  terminal.once('SIGINT', () => controller.abort());
  terminal.once('close', () => controller.abort());
  try {
    if (hidden) process.stderr.write(label + ' ');
    return await terminal.question(hidden ? '' : label + ' ', {signal: controller.signal});
  } finally {
    terminal.close();
    if (hidden) process.stderr.write('\n');
  }
}

export function createWizard(command, args, definitions) {
  const options = {help: {type: 'boolean', short: 'h'}};
  for (const optionName of Object.keys(definitions)) options[optionName] = {type: 'string'};
  const {values: answers, tokens} = parseArgs({args, options, tokens: true});
  if (answers.help) {
    console.log(`Usage: ${command} [options]`);
    for (const [optionName, choices] of Object.entries(definitions)) {
      console.log(`  --${optionName} ${Array.isArray(choices) ? choices.join('|') : choices}`);
    }
    return;
  }
  const used = new Set();
  for (const {name} of tokens) {
    if (used.has(name)) throw new Error(`Duplicate --${name}`);
    used.add(name);
    const choices = definitions[name];
    if (Array.isArray(choices) && !choices.includes(answers[name])) throw new Error(`--${name} expects ${choices.join(' or ')}`);
  }
  async function ask(name, label, fallback = '', pattern = /^.+$/u) {
    let answer = answers[name];
    if (answer === undefined) {
      if (!process.stdin.isTTY) {
        if (!fallback || definitions[name] === yesNo) throw new Error(`Missing --${name}`);
        answer = fallback;
      } else {
        answer = (await question(label + (fallback ? ` [${fallback}]` : ''))).trim() || fallback;
      }
    }
    if (!pattern.test(answer) || /[\r\n\0]/.test(answer)) throw new Error(`Invalid --${name}`);
    return answer;
  }
  async function choose(name, label, choices = definitions[name]) {
    if (!choices.length) throw new Error(`No choices for --${name}`);
    if (answers[name] === undefined && process.stdin.isTTY) {
      choices.forEach((choice, index) => console.error(`${index + 1}. ${choice}`));
    }
    const answer = await ask(name, label);
    if (choices.includes(answer)) return answer;
    if (!answers[name] && /^\d+$/.test(answer) && choices[Number(answer) - 1]) return choices[Number(answer) - 1];
    throw new Error(`Unknown --${name} choice`);
  }
  async function confirm(name, label, fallback = 'no') {
    if (answers[name] === undefined && !process.stdin.isTTY) throw new Error(`Missing --${name} yes|no`);
    return /^(y|yes)$/i.test(await ask(name, label, fallback, /^(y|yes|n|no)$/i));
  }
  return {answers, ask, choose, confirm};
}

export const yesNo = ['yes', 'no'];
