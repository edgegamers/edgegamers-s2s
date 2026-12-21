import { Clients, Translations, type CommandInvocation } from '@s2script/sdk';
import { ChatColors } from '@s2script/cs2';
import english from '../translations/playermodels.phrases.json';

export type PhraseKey = keyof typeof english;

export function loadPhrases(): void { Translations.load('playermodels', english); }

const table: Record<string, string> = Object.fromEntries(Object.entries(ChatColors).map(([k, v]) => [k.toLowerCase(), v]));
table.gray = table.grey!; table.lightblue = table.blue!; table.gold = table.orange!;
table.magenta = table.purple!; table.lightyellow = table.yellow!;

function color(text: string): string {
  return text.replace(/\{([a-z]+)\}/gi, (tag, key: string) => table[key.toLowerCase()] ?? tag);
}

/** Without chat colors: menus, console. */
export function plain(slot: number, key: PhraseKey, ...args: string[]): string {
  return Translations.translate(slot, key, ...args).replace(/\{[a-z]+\}/gi, '');
}

export function phrase(slot: number, key: PhraseKey, ...args: string[]): string {
  return color(Translations.translate(slot, key, ...args));
}

export function say(slot: number, key: PhraseKey, ...args: string[]): void {
  Clients.fromSlot(slot)?.chat(phrase(slot, key, ...args));
}

export function reply(cmd: CommandInvocation, key: PhraseKey, ...args: string[]): void {
  cmd.reply(cmd.replySource === 'chat' ? phrase(cmd.callerSlot, key, ...args) : plain(cmd.callerSlot, key, ...args));
}
