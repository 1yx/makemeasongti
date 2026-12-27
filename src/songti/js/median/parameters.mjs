// 所有长度均用字形单位，除非注明像素数。角度以度表示。

export const RASTER_SCALE = 2; // 栅格化倍率：1 单位 = 2 像素

export const SPUR_MAX = 25; // 短于此（字形单位）的骨架支是衬线毛刺，剪掉

export const TINY_RING = 3; // 外接框两边都不到这个长度的环是切口留下的退化环（点环、1×1 小环），不算墨迹

export const FOOT_COLLAPSE = 0.6; // 捺脚：最宽处之后的截面宽塌到最宽的这个比例以下才算脚（笔尖是缓收，不会塌）

export const FOOT_INSET = 1.5; // 捺的中线顺势延长到出墨迹处后往回收这么多（端点所在像素的覆盖率才够）

export const TURN_WINDOW = 40; // 拐角检测的前后弦长

export const TURN_MIN = 45; // 拐角的最小转角（度）

export const LEG_MIN = 100; // 短于此的腿并入邻腿

export const HOOK_TURN = 60; // 钩笔主路径末端的最大转角至少这么大才算拐出了钩（与走势签名的钩同一个数）

export const HOOK_LEG_MAX = 250; // 钩腿（最大转角之后）至多这么长，更长的转角是折角、不是钩

export const STRAIGHT_RESIDUAL = 3; // 直线腿：中段 60% 拟合的 90 分位残差上限

export const STRAIGHT_FORCED = 40; // 横／竖／提的起笔腿放宽到的残差

export const STRAIGHT_TURN_MAX = 15; // 直线腿内部（去掉两端各 40px）转角的 80 分位上限（度）

export const BLOCK_MAX = 300; // 续段搜索时允许跳过的并笔块长度上限，更长就不是同一笔

export const LINE_END_DEV = 6; // 直线腿两端各 20% 测站上外缘、内缘同向移动量（取较小一侧）的上限，超过即末端弯了、按曲线腿量

export const AXIS_SNAP = 8; // 骨架拟合的方向离横／竖轴不到此角度（度）就贴正（量测站用）

export const AXIS_SNAP_TIGHT = 1.5; // 测站中点拟合的方向离横／竖轴不到此角度（度）才贴正（最终方向用）

export const STATION_STEP = 6; // 测站间距（字形单位）

export const WIDTH_JUMP = 1.25; // 相邻有效测站宽度超过这个比例 + 4px 就是并笔区，停

export const BODY_WIDTH_MIN = 0.9; // 笔身站：截面宽不到笔身宽的这个比例的站，是被斜切的起收边截短的，不进直线的定线与共线判定

export const GRAZE_MIN = 60; // 射线与被击边的夹角小于此（度）算擦边，测站无效

export const MAX_WIDTH = 220; // 截面宽超过此视为射线打到了别的腿，测站无效

export const CAP_MAX = 150; // 端帽（平直边链）的长度上限

export const CAP_REACH = 80; // 端帽搜索：射线最长、顶点离命中点 ≤15、中点离末端 ≤40

export const SIMPLIFY_EPS = 1.2; // 输出简化：近共线点去掉，保留拐点

export const SIMPLIFY_MAX_SEG = 90; // 输出简化后一段的最长
