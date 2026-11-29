// 配布データ加工ツールの起動。作業を読み込み、各欄をつなぐ。
import { $ } from '../../../docs/js/ui.js';
import { load, onChange, onStatus, flush } from './workspace.js';
import * as output from './output.js';
import * as inspector from './inspector.js';
import * as chips from './chips.js';
import * as materials from './materials.js';

onStatus((s) => {
  const box = $('status');
  box.textContent = s.text;
  box.className = `status ${s.kind}`;
});

await load();

onChange(() => {
  output.render();
  inspector.render();
  chips.refresh();
  materials.render();
});

output.init();
inspector.init();
chips.init();
materials.init();

// タブを閉じる・切り替える前に、待っている保存を済ませる
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush();
});

document.body.dataset.ready = 'true';
