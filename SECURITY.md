# Security

## Reporting a vulnerability

Please don't report security problems in a public issue. Use GitHub's private vulnerability
reporting instead: open this repository's **Security** tab and choose **Report a vulnerability**.
Include what you found, how to reproduce it, and which version you tested.

You'll get a reply as soon as a maintainer can look at it. Fixes are released as a new version and
described in the changelog once users have had a chance to update.

## Supported versions

Only the latest release gets security fixes.

## What FrameForge does to stay safe

- The window runs with context isolation and the Chromium sandbox, without Node integration, under
  a strict Content Security Policy.
- The renderer reaches the file system only through a small set of IPC calls, each of which
  validates its input.
- Asset packs contain only media and settings. They're checked when installed and can't run code.
- The app makes no network connections except to download an optional AI model you asked for.
