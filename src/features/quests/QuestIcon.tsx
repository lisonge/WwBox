import { WSvg } from '#src/components/ui/WSvg.tsx'
import main from '#src/assets/quest-icons/SP_IconMap_Task_01_UI.png'
import side from '#src/assets/quest-icons/SP_IconMap_Task_02_UI.png'
import companion from '#src/assets/quest-icons/SP_IconMap_Task_03_UI.png'
import tutorial from '#src/assets/quest-icons/SP_IconMap_Task_11_UI.png'
import exploration from '#src/assets/quest-icons/SP_IconMap_Task_10_UI.png'
import event from '#src/assets/quest-icons/SP_IconMap_Task_14_UI.png'
import crossover from '#src/assets/quest-icons/SP_IconMap_Task_17_1_UI.png'
import tale from '#src/assets/quest-icons/SP_IconMap_Task_18_UI.png'

// 555me/Wuthering-Waves-GameAssets @ 5103f4aac5af87fd6bee08077cf4442a9c2c1a20, UI/UIResources.
// Follow QuestMainType.TrackIconId to TaskMark.MarkPic (Common/Atlas/WorldMapIcon).
// MarkAcceptablePic is the question mark shown before a quest is accepted.
const icons: Partial<Record<number, string>> = {
  1: main,
  2: side,
  3: companion,
  7: tutorial,
  9: exploration,
  10: event,
  16: crossover,
  17: tale,
}

export function QuestIcon({ id, size = 18 }: { id: number; size?: number }) {
  // Hidden quests have no tracking sprite. Match the ring on the other quest markers.
  if (id === 11) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-full text-white"
        style={{
          width: size,
          height: size,
          background: 'var(--quest-hidden-ring)',
          boxShadow: 'var(--quest-hidden-glow)',
        }}
      >
        <WSvg name="achievement-hidden" size={size * 0.72} />
      </span>
    )
  }
  const src = icons[id]
  if (!src) return null

  // The colored ring occupies about 58% of the original sprite. Keep its white center legible.
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-(--color-shadow)"
      style={{ width: size, height: size }}
    >
      <img src={src} alt="" className="size-full scale-[1.72] object-contain" />
    </span>
  )
}
