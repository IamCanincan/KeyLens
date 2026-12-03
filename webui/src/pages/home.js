import { load } from '../api.js';
import { el, card, section, icon, fmtDays, hero } from '../ui.js';

const GREETING = 'Ciallo～(∠・ω< )⌒☆';

function moduleState(status) {
  const keystore = status.keystore || {};
  if (!keystore.running) return { tone: 'bad', pill: '未运行', title: 'Keystore 未运行' };
  if (!keystore.injected) return { tone: 'bad', pill: '未加载', title: '模块未加载' };
  return { tone: 'ok', pill: '运行中', title: '模块已加载' };
}

function problems(status) {
  const items = [];
  if (!status.keystore?.running || !status.keystore?.injected) {
    items.push(['bad', '如果开机完成后仍未加载，请到「日志」查看启动失败原因。']);
  }
  if (status.hook?.present && !status.hook.supported) {
    items.push(['bad', '当前 KeyMint HAL 不受支持，请到「日志」查看详情。']);
  }
  if (status.targets_error) {
    items.push(['bad', '目标名单更新失败，请到「日志」查看原因。']);
  } else if (status.targets?.count === 0) {
    items.push(['warn', '目标名单为空，请到「功能 → 目标名单」选择应用。']);
  }

  const keybox = status.keybox || {};
  if (keybox.expired) {
    items.push(['bad', 'keybox 已过期，请到「功能 → keybox 与出证」更换。']);
  } else if (keybox.strong_ready === false) {
    items.push(!keybox.selected && !keybox.certs && !keybox.not_after
      ? ['warn', '没有生效的 keybox，请到「功能 → keybox 与出证」启用一份。']
      : ['bad', '当前 keybox 未通过本地证书检查，请到「功能 → keybox 与出证」查看详情。']);
  } else if (keybox.strong_ready && Number.isFinite(keybox.days_left) && keybox.days_left <= 7) {
    items.push(['warn', 'keybox ' + fmtDays(keybox.days_left) + '，可到「功能 → keybox 与出证」更换。']);
  }

  if (!items.length) return null;
  const box = card('kl-problem-list');
  for (const [tone, text] of items) {
    const line = el('div', 'kl-problem kl-problem-' + tone);
    line.appendChild(icon(tone === 'bad' ? 'bad' : 'warn'));
    line.appendChild(el('span', null, text));
    box.appendChild(line);
  }
  return section('需要处理', box);
}

export async function render() {
  const { data: status, code, error } = await load('status', {}, { noCache: true });
  if (!status) {
    return card(null, el('p', 'kl-hint', '读不到状态（' + (code || 'E_UNKNOWN') + '）：' + error));
  }

  const page = el('div', 'kl-page');
  const version = status.version ? 'v' + String(status.version).replace(/^v/i, '') : '';
  page.appendChild(hero({ ...moduleState(status), version, note: GREETING }));
  const alerts = problems(status);
  if (alerts) page.appendChild(alerts);
  return page;
}
