import { useCallback, useEffect, useMemo, useState } from 'react'

import { ipc } from '../../../services/ipc-client'
import type { ProjectSessionContext } from '../../../shared/ipc-channels'
import { projectSessionContextFromProject } from '../../../shared/project-session-context'
import { useProjectStore } from '../../../stores/project-store'

/**
 * 设定页哪几栏其实由架构页维护。
 *
 * 背景：`project_core` 里有两组列存着同一件事——
 *   world_setting  设定页·世界观      worldbuilding  架构页·世界观
 *   core_outline   设定页·核心大纲    premise        架构页·故事前提
 *
 * 分开是刻意的（作者手写的骨架不被 AI 覆盖），但这套取舍只活在代码里：
 * 界面上两栏长得一样、都可编辑，作者看不出哪个才是正文要用的那份。
 *
 * 实际后果：作者在设定页写了 1433 字世界观，架构页那栏显示「待生成」，
 * 于是以为没写、再去生成一次；而正文生成时架构有内容就以架构为准，
 * 作者那 1433 字被静默让位——他会以为自己写的东西丢了。
 *
 * 这里把「谁说了算」变成界面上看得见的事实：架构已有内容时，
 * 设定页那一栏**仍然可编辑**（它是作者拍的骨架，不能被 AI 的产物锁住），
 * 只在下方加一行提示，说清完整版在哪、正文用哪份、改完要不要重跑。
 *
 * 曾经试过「改成只读镜像」——不行：框里显示的仍是设定页自己的值（可能是空的），
 * 作者看到「一个空盒子，锁着，写着由架构页维护」，比不提示更困惑。
 *
 * 注意只做「显示层」的收口，不删列、不迁移数据。架构那栏一旦清空，提示就消失。
 */

/** 设定页字段 → 拥有它的架构字段。只有这两组是同义的。 */
const ARCH_OWNED_FIELDS: Readonly<Record<string, 'premise' | 'worldbuilding'>> = {
  coreOutline: 'premise',
  worldSetting: 'worldbuilding',
}

export interface ArchitectureOwnership {
  /** 这一栏是否已由架构页接管 */
  ownedByArchitecture: boolean
  /** 接管它的架构产物有多少字（给提示文案用） */
  archChars: number
}

export function useArchitectureOwnership(projectKey: string): (field: string) => ArchitectureOwnership {
  const project = useProjectStore(s => s.currentProject)
  const session = useMemo(() => projectSessionContextFromProject(project), [project])
  const [contents, setContents] = useState<{ premise: string; worldbuilding: string }>({ premise: '', worldbuilding: '' })

  const read = useCallback(async (target: ProjectSessionContext | null) => {
    if (!target) { setContents({ premise: '', worldbuilding: '' }); return }
    try {
      const core = await ipc.invokeWithProjectSession(target, 'db:project-core-get', target.projectPath) as
        | { premise?: string | null; worldbuilding?: string | null }
        | null
      setContents({
        premise: (core?.premise ?? '').trim(),
        worldbuilding: (core?.worldbuilding ?? '').trim(),
      })
    } catch {
      // 读不到就当作「不由架构维护」：宁可不显示提示，
      // 也不要凭一次失败的读给出错误结论。
      setContents({ premise: '', worldbuilding: '' })
    }
  }, [])

  useEffect(() => { void read(session) }, [session, read, projectKey])

  return useCallback((field: string) => {
    const archField = ARCH_OWNED_FIELDS[field]
    if (!archField) return { ownedByArchitecture: false, archChars: 0 }
    const text = contents[archField]
    return { ownedByArchitecture: Boolean(text), archChars: text.length }
  }, [contents])
}
