// The guide video's words, shared by narrate.ts and assemble.ts. Matches brand/videos/guide-script.md.
export const NARRATION: Record<string, string> = {
  intro: "Here's how to download FrameForge, the free video editor for Windows, and make your first edit.",
  github: 'Go to github dot com, slash Dristical, slash FrameForge. Then click, Download FrameForge for Windows.',
  release: "Scroll down to Assets, and click FrameForge Setup dot exe. Don't pick Source code.",
  open: "Open the file. If Windows says it protected your PC, click More info, then Run anyway. The installer isn't code-signed yet.",
  install: "Accept the licence, choose a folder, and click Install. You don't need administrator rights.",
  shape: 'When FrameForge opens, pick a shape. Vertical is for TikTok, Reels and Shorts.',
  import: 'Click Import media, or drag your clips in.',
  timeline: 'Add clips to the timeline, then trim, split and move them right there.',
  title: 'Add a title from the Text tab, and style it in the inspector.',
  export: "When you're done, export. There's no watermark, ever.",
  outro: 'FrameForge is free and open source. Download it from GitHub.',
};
export const CAPTIONS: Record<string, string> = {
  github: 'Step 1  Open the GitHub page', release: 'Step 2  Download the installer', open: 'Step 3  Open it',
  install: 'Step 4  Install', shape: 'Step 5  Pick a shape', import: 'Step 6  Import your clips',
  timeline: 'Step 7  Edit on the timeline', title: 'Step 8  Add a title', export: 'Step 9  Export',
};
