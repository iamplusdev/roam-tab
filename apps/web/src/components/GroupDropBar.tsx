import { useDroppable } from '@dnd-kit/core';
import type { IconGroup } from '@roamtab/shared';

/** 分组落点 id 前缀，与 dnd-kit 的节点 id 区分 */
export const GROUP_DROP_PREFIX = 'group:';

interface ChipProps {
  group: IconGroup;
  isSource: boolean;
}

function GroupDropChip({ group, isSource }: ChipProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: `${GROUP_DROP_PREFIX}${group.id}`,
    disabled: isSource,
  });

  return (
    <div
      ref={setNodeRef}
      aria-label={`移入分组：${group.name}`}
      data-group-drop={group.id}
      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all duration-150 ${
        isSource
          ? 'border-white/20 bg-white/10 text-white/45'
          : isOver
            ? 'scale-105 border-white bg-white text-slate-900 shadow-[0_8px_22px_-10px_rgba(0,0,0,0.55)]'
            : 'border-white/35 bg-white/20 text-white shadow-[0_4px_14px_-8px_rgba(0,0,0,0.4)]'
      }`}
    >
      <span>{group.name}</span>
      {isSource ? (
        <span className="text-[10px] font-normal opacity-80">当前</span>
      ) : isOver ? (
        <span className="text-[10px] font-normal">松开</span>
      ) : null}
    </div>
  );
}

interface Props {
  groups: IconGroup[];
  sourceGroupId: string;
  /** 控制纵向位置：一言开启时悬浮在一言上方，否则贴近底部 */
  bottomClass: string;
}

/** 拖拽图标时出现的目标分组栏：把图标拖到任意分组胶囊上松手即可移入该分组 */
export function GroupDropBar({ groups, sourceGroupId, bottomClass }: Props) {
  return (
    <div
      className={`pointer-events-none fixed inset-x-0 z-[1000] flex justify-center px-6 ${bottomClass}`}
      aria-label="拖拽到分组"
    >
      <div className="pointer-events-auto flex max-w-full items-center gap-2 overflow-x-auto rounded-full border border-white/25 bg-slate-950/45 px-3 py-2 shadow-[0_14px_36px_-14px_rgba(0,0,0,0.55)] backdrop-blur-xl">
        <span className="whitespace-nowrap pl-1 text-[11px] font-medium tracking-wide text-white/65">
          拖到分组
        </span>
        {groups.map((g) => (
          <GroupDropChip key={g.id} group={g} isSource={g.id === sourceGroupId} />
        ))}
      </div>
    </div>
  );
}
