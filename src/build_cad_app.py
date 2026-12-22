# -*- coding: utf-8 -*-
import json, os
from pathlib import Path

ROOT_DIR = Path(os.path.abspath(__file__)).parent.parent
DATA_PATH = ROOT_DIR / 'data' / 'riduck_workout_catalog.json'
DIST_DIR = ROOT_DIR / 'dist'
OUT_HTML_PATH = DIST_DIR / 'cad_planning.html'

# Load full 133 Riduck workouts and compact them for crisp single-file embedding
cat = json.load(open(DATA_PATH, encoding='utf-8'))

PURE_CADENCE_TORQUE_IDS = {'LCT_2X15', 'LCT_3X10', 'LCT_5X5', 'SKILL_CADENCE_45', 'TEMPO_4X4_CAD'}

compact_workouts = []
for w in cat['workouts']:
    # Compact segments: [typeCode, durSec, from, to, basisCode, cadOrNull, roleCode, isRecov]
    # typeCode: W=Warmup, S=SteadyState, I=IntervalsT, C=Cooldown, F=FreeRide
    # basisCode: r=relative, w=watts, n=none
    # roleCode: W=WARMUP, M=WORK, R=RECOVERY, C=COOLDOWN
    tmap = {'Warmup':'W', 'SteadyState':'S', 'IntervalsT':'I', 'Cooldown':'C', 'FreeRide':'F'}
    bmap = {'relative':'r', 'watts':'w', 'none':'n'}
    rmap = {'WARMUP':'W', 'WORK':'M', 'RECOVERY':'R', 'COOLDOWN':'C'}
    segs = []
    work_hi_sec = 0
    for s in w['segments']:
        dur = int(s.get('duration', 0))
        fr = round(float(s.get('from', 0)), 3)
        to = round(float(s.get('to', fr)), 3)
        b = bmap.get(s.get('basis', 'relative'), 'r')
        cad = s.get('cadence')
        rc = rmap.get(s.get('role', 'M'), 'M')
        rec = 1 if s.get('recovery') else 0
        if b == 'r' and max(fr, to) >= 0.85 and not rec:
            work_hi_sec += dur
        segs.append([tmap.get(s.get('type', 'SteadyState'), 'S'), dur, fr, to, b, cad, rc, rec])

    TR_ZH_MAP = {
        'AW2_AERO_T1': '1分钟区间达成率 (85% ±5%)',
        'AW2_AERO_T2': '节奏区间达成率 (85% ±5%)',
        'AW2_AERO_T3': '节奏功率维持率 (第3组 ÷ 第1组)',
        'AW2_CLIMB_T1': '功率与踏频双达成率 (80% ±5%, 75rpm ±5)',
        'AW2_CLIMB_T2': '第3爬坡段 95%·65rpm 双达成率',
        'AW2_CLIMB_T3': '105% 加速后 90% 稳态达成率',
        'AW2_CLIMB_T4': '后半程20分钟维持率 (后20m ÷ 前20m)',
        'AW2_FONDO_T1': '爬坡功率维持率 (第3坡 ÷ 第1坡)',
        'AW2_FONDO_T2': '爬坡功率维持率 (第3坡 ÷ 第1坡)',
        'AW2_FONDO_T3': '爬坡功率维持率 (第4坡 ÷ 第1坡)',
        'AW2_FONDO_T4': '爬坡功率维持率 (第4坡 ÷ 第1坡)',
        'AW2_FTP_T1': '主项功率维持率 (第3组 ÷ 第1组)',
        'AW2_FTP_T2': '主项功率维持率 (第2组 ÷ 第1组)',
        'AW2_FTP_T3': '主项功率维持率 (第3组 ÷ 第1组)',
        'AW2_FTP_T4': '主项功率维持率 (第2组 ÷ 第1组)',
        'AW2_GEN_T1': '节奏区间达成率 (80% ±5%)',
        'AW2_GEN_T2': '节奏区间达成率 (80% ±5%)',
        'AW2_GEN_T3': '节奏功率维持率 (第2组 ÷ 第1组均功)',
        'AW2_GRAVEL_T1': '拉扯后 80% 稳态达成率',
        'AW2_GRAVEL_T2': '拉扯后 85% 稳态达成率',
        'AW2_GRAVEL_T3': '主项功率维持率 (第3组 ÷ 第1组)',
        'AW2_GRAVEL_T4': '主项功率维持率 (第2组 ÷ 第1组)',
        'AW2_GROUP_T1': '30秒加速达成率 (115% ±5%)',
        'AW2_GROUP_T2': '30秒加速达成率 (120% ±5%)',
        'AW2_GROUP_T3': '后段5次加速达成率 (130% ±5%)',
        'AW2_GROUP_T4': '主项功率维持率 (第2组 ÷ 第1组)',
        'AW2_GROUP_T5': '主项功率维持率 (第3组 ÷ 第1组)',
        'AW2_HILL_T1': '功率与踏频双达成率 (90% ±5%, 75rpm ±5)',
        'AW2_HILL_T2': '坡段功率维持率 (第3组 ÷ 第1组)',
        'AW2_HILL_T3': '2分钟 125% 双达成率',
        'AW2_HILL_T4': '组间功率维持率 (第2大组 ÷ 第1大组)',
        'AW2_HILL_T5': '坡段功率维持率 (第4组 ÷ 第1组)',
        'AW2_RACE_T1': '30秒 110% 达成率',
        'AW2_RACE_T2': '30秒 140% 达成率',
        'AW2_RACE_T3': '30秒 140% 达成率',
        'AW2_RACE_T4': '核心组 20秒 160% 达成率',
        'AW2_RACE_T5': '组间功率维持率 (第2大组 ÷ 第1大组)',
        'AW2_RET_T1': '功率与踏频双达成率 (65% ±5%, 目标踏频 ±5)',
        'AW2_RET_T2': '主项功率维持率 (第3组 ÷ 第1组均功)',
        'AW2_RET_T3': '主项功率维持率 (第2组 ÷ 第1组均功)',
        'AW2_ROAD_T1': '5分钟 100% 爬坡达成率',
        'AW2_ROAD_T2': '1分钟 120% 进攻达成率',
        'AW2_ROAD_T3': '1分钟 120% 进攻达成率',
        'AW2_ROAD_T4': '1分钟 120% 进攻达成率',
        'AW2_ROAD_T5': '1分钟 125% 进攻达成率',
        'AW2_SPRINT_T1': '目标功率达标次数 (单次均功 ≥95%目标)',
        'AW2_SPRINT_T2': '目标功率达标次数',
        'AW2_SPRINT_T3': '第6次冲刺达成率 (200% ±5%)',
        'AW2_SPRINT_T4': '疲劳后2次冲刺达成率 (200% ±5%)',
        'AW2_SPRINT_T5': '带冲段达成率 (125% ±5%)',
        'AW2_STAM_T1': '尾段10分钟达成率 (80% ±5%)',
        'AW2_STAM_T2': '尾段15分钟达成率 (80% ±5%)',
        'AW2_STAM_T3': '后程节奏维持率 (第2组 ÷ 第1组)',
        'AW2_TT_T1': '主项功率维持率 (第3组 ÷ 第1组)',
        'AW2_TT_T2': '主项功率维持率 (第2组 ÷ 第1组)',
        'AW2_TT_T3': '主项功率维持率 (第2组 ÷ 第1组)',
        'AW2_TT_T4': '主项功率维持率 (第3组 ÷ 第1组)',
        'AW2_ULTRA_T1': '坡段功率维持率 (末坡 ÷ 首坡)',
        'AW2_ULTRA_T2': '坡段功率维持率 (末坡 ÷ 首坡)',
        'AW2_ULTRA_T3': '坡段功率维持率 (末坡 ÷ 首坡)',
        'AW2_VO2_T1': '2分钟最大摄氧达成率 (105% ±5%)',
        'AW2_VO2_T2': '3分钟最大摄氧达成率 (110% ±5%)',
        'AW2_VO2_T3': '第3组达成率 (110% ±5%)',
        'AW2_VO2_T4': '第4组达成率 (110% ±5%)',
        'AW2_VO2_T5': '第5组达成率 (110% ±5%)',
        'AW2_WEIGHT_T1': '单次做功消耗 (kJ)',
        'AW2_WEIGHT_T2': '单次做功消耗 (kJ)',
        'AW2_WEIGHT_T3': '单次做功消耗 (kJ)'
    }
    rs = w.get('recoveryStretch')
    rs_compact = {'recSegs': rs['markedCount']} if (rs and rs.get('markedCount', 0) > 0) else None

    tr = w.get('tracking')
    tr_compact = {'k': tr['kind'], 'l': TR_ZH_MAP.get(w['id'], tr['label'])} if tr else None

    compact_workouts.append({
        'id': w['id'],
        'f': w['folder'],
        'n': w['name'],
        'cat': w['category'],
        'p': w['primaryPurpose'],
        'int': w['intensity'],
        'dm': w['durationMinutes'],
        'tss': w['tss'] if w['tss'] is not None else 35,
        'lv': w['level'] if w['level'] is not None else 6,
        'mlv': w['minLevel'] or 1,
        'tier': w['tier'],
        'tc': w['tierCount'],
        'obj': w['objectives'],
        'cm': w['controlMode'],
        'ms': w['minSegmentSec'],
        'mp': w['maxPowerPct'],
        'cad': w['cadences'],
        'pureCT': 1 if w['id'] in PURE_CADENCE_TORQUE_IDS else 0,
        'whs': work_hi_sec,
        'mut': w['allowedMutations'],
        'out': w['outdoorConversionSupport'],
        'oalt': w['outdoorAlternativeIds'],
        'rs': rs_compact,
        'tr': tr_compact,
        'segs': segs
    })

# Add 3 custom real-data-derived Outdoor Distance Templates
outdoor_templates = [
    {
        'id': 'OUTDOOR_55KM_BASE_TEMPO', 'f': 'outdoor', 'n': '户外 55KM 节奏耐力模拟',
        'cat': 'MEDIUM-INTENSITY', 'p': 'OUTDOOR_55KM', 'int': 'MEDIUM', 'dm': 120, 'tss': 130,
        'lv': 6, 'mlv': 1, 'tier': 1, 'tc': 3, 'obj': ['LONG_DISTANCE', 'FTP_THRESHOLD'],
        'cm': 'ERG', 'ms': 300, 'mp': 88, 'cad': [90], 'pureCT': 0, 'whs': 3600,
        'mut': ['KEEP', 'MOVE_WITHIN_WEEK', 'REDUCE_DURATION', 'REDUCE_REPETITIONS', 'REPLACE_WITH_EASY_SESSION', 'REST'],
        'out': 'SUPPORTED', 'oalt': [], 'rs': None, 'tr': {'k': 'HOLD', 'l': '4组节奏巡航维持率'},
        'segs': [
            ['W', 900, 0.58, 0.72, 'r', 90, 'W', 0],
            ['S', 900, 0.74, 0.74, 'r', 90, 'W', 0],
            ['I', 900, 0.86, 0.86, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['I', 900, 0.86, 0.86, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['I', 900, 0.88, 0.88, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['I', 900, 0.88, 0.88, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['C', 600, 0.68, 0.52, 'r', 85, 'C', 0]
        ]
    },
    {
        'id': 'OUTDOOR_55KM_RACE_SIM', 'f': 'outdoor', 'n': '户外 55KM 强度路骑模拟（主力）',
        'cat': 'HIGH-INTENSITY', 'p': 'OUTDOOR_55KM', 'int': 'HIGH', 'dm': 120, 'tss': 148,
        'lv': 9, 'mlv': 3, 'tier': 2, 'tc': 3, 'obj': ['LONG_DISTANCE', 'FTP_THRESHOLD', 'ROAD_RACE'],
        'cm': 'ERG', 'ms': 180, 'mp': 100, 'cad': [90], 'pureCT': 0, 'whs': 3600,
        'mut': ['KEEP', 'MOVE_WITHIN_WEEK', 'REDUCE_DURATION', 'REDUCE_REPETITIONS', 'REPLACE_WITH_EASY_SESSION', 'REST'],
        'out': 'SUPPORTED', 'oalt': [], 'rs': None, 'tr': {'k': 'HOLD', 'l': '55KM 甜区+阈值组合维持率'},
        'segs': [
            ['W', 900, 0.60, 0.74, 'r', 90, 'W', 0],
            ['S', 600, 0.76, 0.76, 'r', 90, 'W', 0],
            ['I', 720, 0.90, 0.90, 'r', 90, 'M', 0], ['I', 180, 1.00, 1.00, 'r', 90, 'M', 0], ['I', 300, 0.70, 0.70, 'r', 90, 'R', 1],
            ['I', 720, 0.90, 0.90, 'r', 90, 'M', 0], ['I', 180, 1.00, 1.00, 'r', 90, 'M', 0], ['I', 300, 0.70, 0.70, 'r', 90, 'R', 1],
            ['I', 720, 0.90, 0.90, 'r', 90, 'M', 0], ['I', 180, 1.00, 1.00, 'r', 90, 'M', 0], ['I', 300, 0.70, 0.70, 'r', 90, 'R', 1],
            ['I', 720, 0.90, 0.90, 'r', 90, 'M', 0], ['I', 180, 1.00, 1.00, 'r', 90, 'M', 0], ['I', 300, 0.70, 0.70, 'r', 90, 'R', 1],
            ['C', 900, 0.68, 0.52, 'r', 85, 'C', 0]
        ]
    },
    {
        'id': 'OUTDOOR_65KM_HILLY_PEAK', 'f': 'outdoor', 'n': '户外 65KM 丘陵峰值拉练模拟',
        'cat': 'HIGH-INTENSITY', 'p': 'OUTDOOR_55KM', 'int': 'HIGH', 'dm': 135, 'tss': 172,
        'lv': 11, 'mlv': 6, 'tier': 3, 'tc': 3, 'obj': ['LONG_DISTANCE', 'HILL_CLIMB', 'ROAD_RACE'],
        'cm': 'ERG', 'ms': 300, 'mp': 104, 'cad': [90], 'pureCT': 0, 'whs': 4500,
        'mut': ['KEEP', 'MOVE_WITHIN_WEEK', 'REDUCE_DURATION', 'REDUCE_REPETITIONS', 'REPLACE_WITH_EASY_SESSION', 'REST'],
        'out': 'SUPPORTED', 'oalt': [], 'rs': None, 'tr': {'k': 'HOLD', 'l': '65KM 5组爬坡阈值维持率'},
        'segs': [
            ['W', 900, 0.60, 0.74, 'r', 90, 'W', 0],
            ['I', 600, 0.92, 0.92, 'r', 90, 'M', 0], ['I', 300, 1.04, 1.04, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['I', 600, 0.92, 0.92, 'r', 90, 'M', 0], ['I', 300, 1.04, 1.04, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['I', 600, 0.92, 0.92, 'r', 90, 'M', 0], ['I', 300, 1.04, 1.04, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['I', 600, 0.92, 0.92, 'r', 90, 'M', 0], ['I', 300, 1.04, 1.04, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['I', 600, 0.92, 0.92, 'r', 90, 'M', 0], ['I', 300, 1.04, 1.04, 'r', 90, 'M', 0], ['I', 300, 0.68, 0.68, 'r', 90, 'R', 1],
            ['S', 600, 0.72, 0.72, 'r', 90, 'C', 0],
            ['C', 600, 0.66, 0.48, 'r', 85, 'C', 0]
        ]
    }
]

all_catalog = compact_workouts + outdoor_templates
catalog_json_str = json.dumps(all_catalog, ensure_ascii=False, separators=(',', ':'))
print(f"Embedded {len(compact_workouts)} Riduck + {len(outdoor_templates)} Outdoor = {len(all_catalog)} workouts ({len(catalog_json_str)//1024} KB)")


SRC_DIR = Path(os.path.abspath(__file__)).parent
BUILD_PARTS = [
    'templates/shell_head.html',
    'styles/app.css',
    'templates/shell_nav.html',
    'templates/tab_workouts.html',
    'templates/tab_planner.html',
    'templates/tab_history.html',
    'templates/tab_analytics.html',
    'templates/tab_settings.html',
    'templates/tab_coach.html',
    'templates/tab_fueling.html',
    'templates/shell_footer.html',
    'js/01_state_injury.js',
    'js/02_archery_atss.js',
    'js/03_catalog_compiler.js',
    'js/04_readiness.js',
    'js/05_scheduler.js',
    'js/06_tab_renderers.js',
    'js/07_remote_audit_m8.js',
    'js/08_analytics_models.js',
    'js/09_hrdc.js',
    'js/10_metabolic_lab.js',
    'js/11_icu_sync.js',
    'js/12_ai_coach.js',
    'js/13_fueling.js',
    'js/14_events_nav.js',
    'js/15_poster.js',
    'js/16_init_selftest.js',
]

html = ''.join((SRC_DIR / rel).read_text(encoding='utf-8') for rel in BUILD_PARTS) + '</script>\n</body>\n</html>\n'

out_html = html.replace('__CATALOG_JSON__', catalog_json_str)
DIST_DIR.mkdir(parents=True, exist_ok=True)
with open(OUT_HTML_PATH, 'w', encoding='utf-8', newline='\n') as f:
    f.write(out_html)
print(f"Wrote {OUT_HTML_PATH} ({len(out_html)//1024} KB)")
