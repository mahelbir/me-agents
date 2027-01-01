import {resolve} from 'node:path';
import {runCommand} from './cli.mjs';

export function quoteRemote(argument) {
  return "'" + String(argument).replaceAll("'", "'\\''") + "'";
}

export function checkAlias(alias) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(alias)) throw new Error('Invalid SSH alias');
  return alias;
}

export function remote(alias, command, {options = [], input, silent = false, check = true, reportOutput = false} = {}) {
  const execution = runCommand('ssh', ['-o', 'BatchMode=yes', ...options, checkAlias(alias), command], {input, check: check && !reportOutput});
  if (check && reportOutput && execution.status !== 0) {
    throw new Error([`ssh failed (${execution.status ?? execution.signal})`, execution.stdout, execution.stderr].filter(Boolean).join('\n'));
  }
  if (!silent && execution.stderr) process.stderr.write(execution.stderr);
  return check ? execution.stdout.trimEnd() : execution;
}

export function upload(alias, files, folder) {
  if (!/^\/[A-Za-z0-9_./-]+$/.test(folder)) throw new Error('Invalid upload path');
  runCommand('scp', ['-q', '-o', 'BatchMode=yes', ...files.map(file => resolve(file)), checkAlias(alias) + ':' + folder + '/']);
}

export function parseSettings(output) {
  return Object.fromEntries(output.split(/\r?\n/).flatMap(line => {
    const match = /^(\w+)=(.*)$/.exec(line);
    return match ? [[match[1], match[2]]] : [];
  }));
}

export function readLogin(alias) {
  const lines = runCommand('ssh', ['-G', checkAlias(alias)]).stdout.split(/\r?\n/);
  const field = name => lines.find(line => line.startsWith(name + ' '))?.slice(name.length + 1);
  const host = field('hostname');
  const user = field('user');
  const port = field('port');
  validateLogin(host, user, port);
  return {alias, host, user, port, identities: lines.filter(line => line.startsWith('identityfile ')).map(line => line.slice(13))};
}

export function validateLogin(host, user, port) {
  if (!host || !/^[a-zA-Z0-9_:][a-zA-Z0-9_.:-]*$/.test(host) ||
      !user || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(user) ||
      !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid SSH host, user or port');
}

export function fingerprint(publicKey) {
  const keyInfo = runCommand('ssh-keygen', ['-lf', '-'], {input: publicKey + '\n'}).stdout;
  const digest = keyInfo.split(/\s+/)[1];
  if (!digest) throw new Error('Invalid public key');
  return digest;
}
