import { describe, expect, it } from 'vitest'
import { analyzeNovelSlop, buildDeslopGuidancePrompt } from '../novel-slop-check'

describe('analyzeNovelSlop', () => {
  it('flags dense AI-slop tics, carved adverbs, connectors, rule-of-three, and stage-direction openers', () => {
    const sloppy = [
      '十一点十七分，雨砸下来——像整袋玻璃弹珠——门被人踹了一脚，准确地说，是用脚背顶的。',
      '二楼客厅里，他左手端碗，右手捏着皱巴巴的纸，眼里闪过一丝近乎傲慢的轻蔑，没有恐惧，只有冷静。',
      '随后，他眼皮动了动，闻言动作一顿，心里一凛，声音很轻地说这像什么都没发生过。',
      '紧接着，正常人撞见这幅画面早就吓瘫了，左妄却连脚步都没退半步。',
      '楼下巷子里，不知何时多出某种严丝合缝的阴影，骤然逼近，猛地抬手，缓缓凑近，格外清晰，彻底失控。',
      '走廊尽头，偏偏这时候他注意到失真、平板、一字一顿的杂音，于是然而居然竟然发出了歪歪扭扭、硬邦邦的声响。',
      '黑暗里，他嘴唇动了动，仿佛空气凝滞，宛如铁板一块，滴下来的不是水，是黑油——他愣了愣，笑了一下，顿了一下，自言自语了一下。',
    ].join('\n')

    const report = analyzeNovelSlop(sloppy)
    expect(report.level).toBe('heavy')
    expect(report.score).toBeGreaterThanOrEqual(60)
    expect(report.metrics.find(m => m.key === 'dash')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'simile')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'cliche_structure')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'micro_expression')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'filter_hedge')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'connector_chain')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'rule_of_three')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'camera_opener')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'narrator_foil')?.exceeded).toBe(true)
    expect(report.metrics.find(m => m.key === 'weak_action')?.exceeded).toBe(true)

    const guidance = buildDeslopGuidancePrompt(report, 'zh-CN')
    expect(guidance).toContain('过滤词')
    expect(guidance).toContain('承接转折词')
    expect(guidance).toContain('时间/地点分镜起手')
  })

  it('scores clean, in-medias-res human-style fiction as clean with zero exceeded metrics', () => {
    const clean = [
      '“大门敞着，你是打算请小偷上来给你捐款？”',
      '苏老板脚背把门顶开，端着碗泡面往茶几上一放，一张八千二百七十四的欠条直接拍在左妄脑门上。',
      '左妄把纸从脸上揭下来，瞅见角落那只小乌龟，往嘴里丢了颗薄荷糖咬得咔嘣响。“锁坏了。再说你每次跑上来催债都算服务费，可楼梯是公摊，按物权法你这叫违规收费，我明早打12315问问？”',
      '后脑勺挨了一巴掌，不疼。“滚犊子。楼下赵桂芳哭得快断气了，把我货架都撞塌了。她男人跑外卖的，前天晚上接了咱这楼一单，到现在没回过家。派出所只给登了个记，她出五百块找你捞人。”',
      '苏老板掏出一把零钱拍在桌上：“定金三百，扣掉你上月四十七电费，剩两百五十三。干不干？不干我明天换锁。”',
      '左妄端起面吸溜了一口：“叫她上来。”',
      '赵桂芳眼睛肿得快睁不开了，颠三倒四讲半天，大意是她男人陈德胜前天晚上九点四十接了112号的单，之后电话没人接，昨天下午关了机。订单备注写着“放门口，别敲门，家里有病人”。',
      '“最后定位呢？”',
      '“站点给查了，九点五十二断在纺织厂后头那条巷子。下雨天他爱走那儿抄近道，我今早去转了两圈，车和人都没影。”',
      '左妄捞起桌上的零钱和钥匙往外走，回头问：“定金不退。活的五百，死的也五百。行不行？”',
    ].join('\n\n')

    const report = analyzeNovelSlop(clean)
    expect(report.level).toBe('clean')
    expect(report.issueCount).toBe(0)
    expect(report.score).toBeLessThanOrEqual(15)
    expect(report.sentenceCv).not.toBeNull()
    expect(report.sentenceCv!).toBeGreaterThanOrEqual(0.35)
  })

  it('detects overly uniform sentence rhythm on long passages (low burstiness)', () => {
    const uniformSentence = '今天晚上老街下着很大的暴雨积水漫过了台阶。'
    const flatText = Array.from({ length: 24 }, () => uniformSentence).join('')
    const report = analyzeNovelSlop(flatText)
    const burstiness = report.metrics.find(m => m.key === 'burstiness')
    expect(burstiness?.exceeded).toBe(true)
    expect(report.sentenceCv).toBe(0)
  })

  it('avoids false positives on single-char staccato dialogue, 一瞬间, and vivid similes in long chapters', () => {
    const baseScene = [
      '电驴冲进幸福路夜市的一瞬间，左妄的耳朵先炸了。高架桥底下的路灯从巷口一盏盏黑过来，像有人提着剪子在剪电线。',
      '“您、已、超、时。”坏蓝牙音箱滋啦作响，“请、完、成、配、送。”',
      '“超时四十九小时，按规矩我送你一、星、差、评。”左妄拧死电门甩出一蓬黑泥水，摊位塑料棚攒得跟牛皮癣似的，烤鱿鱼摊主骂骂咧咧躲开。',
      '赤兔倒了。',
      '关东煮飞了。',
      '“谁踩了我的萝卜？！”穿睡衣的女孩拎着把不锈钢菜刀从蒸汽里钻出来，手里还举着半截泡发白萝卜。',
      '左妄单脚撑地把电驴横过来，回头冲着亮黄雨衣喊：“大姐，算它账上，它刚接了加急单，急着冲好评呢！”',
    ].join('\n\n')
    // Repeat to simulate a ~3,600-char chapter with healthy burstiness and zero true AI clichés
    const longChapter = Array.from({ length: 12 }, (_, idx) => `${baseScene}（第${idx + 1}回合）`).join('\n\n')
    const report = analyzeNovelSlop(longChapter)
    expect(report.metrics.find(m => m.key === 'rule_of_three')?.count).toBe(0)
    expect(report.metrics.find(m => m.key === 'cliche_structure')?.count).toBe(0)
    expect(report.metrics.find(m => m.key === 'micro_expression')?.count).toBe(0)
  })
})
