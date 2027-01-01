---
name: kit-scripts
description: Write, review or test local Node.js tools and remote Bash scripts, including CLI prompts, shared storage, SSH, Linux services, package managers and firewall changes.
allowed-tools: Skill
---

# Kit scripts

## Local commands

Read the nearest tool and its tests first. Use the calling project's kit
adapter when available. Otherwise use the shared modules in `kit/scripts/`
from the kit checkout or through `~/.agents/kit/scripts/`.
Use Node.js ES modules and built-ins on Windows, macOS and Linux.
Keep local commands independent of Bash, WSL, Unix utilities and npm packages.
Run external programs with argument arrays and no local shell.
Resolve bundled files from the module and user-supplied paths from the
caller's working directory. Support paths containing spaces and Unicode.

- Export `main(args)` and use `runDirect` for direct execution.
- Use `kit/scripts/cli.mjs` for options, prompts and external programs.
  Give each wizard question a flag. Show help before any I/O.
  Default risky choices to no. Require explicit flags without a terminal.
  Show current and target state before applying changes.
  Preserve skipped settings. Secret flags select the input method only.
- Use `kit/scripts/ssh.mjs` for remote commands, quoting and uploads.
  Keep application-specific server selection in the calling project.
  Validate aliases, ports and resource names before building commands.
- Use `kit/scripts/storage.mjs` to lock a file before reading and updating
  it. Validate the new contents before replacing the original atomically.
  Keep each specialist skill's data under
  `~/.agents/data/agents/<agent>/skills/<skill>/`.
- Keep secrets out of arguments, logs, cache files and chat.
  Use the system credential store, hidden input or a pipe.
- For changes to the kit installer, follow its `.agents/docs/setup.md`.

## Remote Bash

Keep server-side scripts independent of Node.js. For a tool with companion
files, keep the local wizard in `install.mjs` and remote files in `server/`.
Use lowercase, kebab-case names. Derive unit and executable names from the
tool folder. Prefix a drop-in with a number only when ordering requires it.

- Use Bash 5 on the server, `set -euo pipefail` and `export LC_ALL=C`.
  Use small functions, a common failure handler and a main entry point.
  Assign command substitutions before passing them to another command
  so failures propagate. Name yes/no flags as questions.
- Upload temporary files over SCP to a private directory created by
  `mktemp -d`. Clean it up in a `finally` block.
- For configuration tools, make `check` read-only and return
  `key=value` lines. Validate all settings before `apply`. Use `sudo -n`
  for privileged steps when required.
- Detect the distro with ID and ID_LIKE in `/etc/os-release`. Account for
  Debian, RHEL (dnf or yum, EPEL outside Fedora), SUSE and Arch.
  Fail clearly for unsupported systems or missing systemd.
- Pin downloads to a version and verify SHA-256. Compare before writing,
  reload services only after changes and preserve existing secrets.
  Remove superseded installed files only after replacements work.
- Before changes that could block SSH, arm a rollback timer with
  `systemd-run`. Cancel it only after a fresh SSH login succeeds.
  Check `sshd -t` and `sshd -T`. Verify effective settings because distro
  and cloud-init drop-ins can take precedence.

## Testing

Use `node --test` with a temporary home and fake external commands.
Cover invalid flags, noninteractive runs, declined changes, secret handling
and partial failures. Use a second working directory for path checks.
Keep tests away from real SSH keys, live accounts and running servers.
Test external roles with temporary fixtures, independent of private checkouts.
Run `bash -n` on every changed Bash script. Start with a preview or a read-only
check. Require explicit user approval before changing a live server.
