// Node has no window; the plugin reaches timers through it, as Obsidian's lint rules ask.
if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
