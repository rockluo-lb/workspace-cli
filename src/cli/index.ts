#!/usr/bin/env node
// Host callbacks run even outside Vibe projects. Keep normal CLI startup out of their deadline.
if (process.argv[2] === 'hooks') {
	const { Command } = await import('commander');
	const { registerHooksCommand } = await import('./commands/hooks.js');
	const program = new Command().name('vibe');
	registerHooksCommand(program);
	await program.parseAsync();
} else {
	await import('./main.js');
}
