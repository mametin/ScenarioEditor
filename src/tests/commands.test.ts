import { describe, expect, it } from 'vitest';
import { matchCommands, normalizeCommandText, type PaletteCommand } from '../components/workbench/commands';

const command = (id: string, category: string, label: string, keywords?: string): PaletteCommand => ({ id, category, label, keywords, run: () => {} });
const commands = [
  command('save', 'ファイル', 'JSONバックアップを保存'),
  command('graph', '表示', 'グラフ'),
  command('add', 'グラフ', 'ノードを追加', '新規 作成'),
  command('arrange', 'グラフ', '自動整列'),
  command('dark', '表示', 'ダークモード'),
];

describe('コマンドパレット', () => {
  it('検索語がないときは最近使ったコマンドを先に、それ以外は元の順に並べる', () => {
    expect(matchCommands(commands, '', ['dark', 'arrange']).map(item => item.id)).toEqual(['dark', 'arrange', 'save', 'graph', 'add']);
  });
  it('すべての語を分類・名前・別名のどこかに含むコマンドだけを返す', () => {
    expect(matchCommands(commands, 'グラフ 整列').map(item => item.id)).toEqual(['arrange']);
    expect(matchCommands(commands, '新規').map(item => item.id)).toEqual(['add']);
    expect(matchCommands(commands, '存在しない')).toEqual([]);
  });
  it('名前に一致するコマンドを分類だけの一致より先にする', () => {
    expect(matchCommands(commands, 'グラフ').map(item => item.id)).toEqual(['graph', 'add', 'arrange']);
  });
  it('全角・半角とひらがな・カタカナの違いを無視する', () => {
    expect(normalizeCommandText('ＪＳＯＮ')).toBe('json');
    expect(matchCommands(commands, 'json').map(item => item.id)).toEqual(['save']);
    expect(matchCommands(commands, 'のーど').map(item => item.id)).toEqual(['add']);
    expect(matchCommands(commands, 'ﾀﾞｰｸ').map(item => item.id)).toEqual(['dark']);
  });
});
