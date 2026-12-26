import { useEffect, useState } from 'react';
import { Radio, Waves, Image as ImageIcon, WifiOff } from 'lucide-react';
import { featureEnabled } from '../api';
import { useAuth } from '../state';
import type { ModesTab, PageKey } from '../nav';
import { EmptyState, notify } from '../ui';
import type { PlaybackHandle } from '../audio';
import { Ft8Panel } from './modes/Ft8Panel';
import { CwPanel } from './modes/CwPanel';
import { SstvPanel } from './modes/SstvPanel';

const TABS: Array<{ key: ModesTab; feature: 'ft8' | 'cw' | 'sstv'; label: string; sub: string; icon: any }> = [
  { key: 'ft8', feature: 'ft8', label: 'FT8 / FT4', sub: '时隙 · 瀑布 · 自动应答', icon: Radio },
  { key: 'cw', feature: 'cw', label: 'CW 莫尔斯', sub: '练习 · 侧音 · 音频抄收', icon: Waves },
  { key: 'sstv', feature: 'sstv', label: 'SSTV', sub: '图片编码 · 音频解码', icon: ImageIcon },
];

export function ModesPage({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const { session } = useAuth();
  const features = session?.features || {};
  const enabled = TABS.filter((t) => featureEnabled(features, t.feature));
  const [tab, setTab] = useState<ModesTab>(enabled[0]?.key || 'ft8');

  useEffect(() => {
    if (!enabled.some((t) => t.key === tab) && enabled.length > 0) setTab(enabled[0].key);
  }, [enabled, tab]);

  if (enabled.length === 0) {
    return (
      <>
        <div className="topbar"><div><h1>数字模式</h1><p>管理员已关闭所有内置数字模式模块。</p></div></div>
        <div className="card"><EmptyState icon={<WifiOff size={32} />} title="数字模式暂不可用" text="FT8/FT4、CW 与 SSTV 模块已被管理员关闭。请稍后再试或联系管理员。" /></div>
      </>
    );
  }

  return (
    <>
      <div className="topbar">
        <div><h1>数字模式</h1><p>内置 FT8/FT4 编解码与自动应答、CW 练习和侧音抄收、SSTV 图片编码解码。全部在本地设备上处理音频。</p></div>
      </div>
      <div className="modes-tabs">
        {enabled.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.key} className={`modes-tab ${tab === t.key ? 'active' : ''}`} onClick={() => setTab(t.key)}>
              <span className="modes-tab-icon"><Icon size={18} /></span>
              <span><strong>{t.label}</strong><small>{t.sub}</small></span>
            </button>
          );
        })}
      </div>
      {tab === 'ft8' && enabled.some((t) => t.key === 'ft8') && <Ft8Panel onOpenSettings={onOpenSettings} />}
      {tab === 'cw' && enabled.some((t) => t.key === 'cw') && <CwPanel />}
      {tab === 'sstv' && enabled.some((t) => t.key === 'sstv') && <SstvPanel />}
    </>
  );
}
