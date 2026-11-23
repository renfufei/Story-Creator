#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 primary-semantic-domains.tsv（2024 修订版教材口径）。

背景：2024 修订版 PEP 教材把三上~六上 6 册整体重编，旧域表里的词有 78% 已不存在。
本脚本按新教材单元主题重新划分语义域，只覆盖需要改的 6 册；
五下 / 六下（pep-5-2 / pep-6-2）沿用旧域表原样保留。

用法
  python3 docs/pep-2024-newtext/gen_domains.py            # 只检查，打印报告
  python3 docs/pep-2024-newtext/gen_domains.py --write     # 覆盖 TSV

规则（与 build_semantic_themes.py 对齐）
  · 每册每域 ≥3 词，否则构建脚本会报「域不足 3 词」；
  · 每个词必须在本册域表里精确出现（脚本只认 词@册 与通用词两种写法，本表不用通用词）；
  · 域顺序 = 行序；域内词序 = 课本词表顺序（生成时按词表下标排序）。
"""
import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'src/test/resources/learn/pep-words-source')
TSV = os.path.join(SRC, 'primary-semantic-domains.tsv')
NEW = os.path.join(ROOT, 'docs/pep-2024-newtext')
JSON_PATH = os.path.join(ROOT, 'src/main/resources/learn/pep-words.json')

BOOK_ORDER = ['pep-3-1', 'pep-3-2', 'pep-4-1', 'pep-4-2',
              'pep-5-1', 'pep-5-2', 'pep-6-1', 'pep-6-2']
NEW_BOOKS = ['pep-3-1', 'pep-3-2', 'pep-4-1', 'pep-4-2', 'pep-5-1', 'pep-6-1']

SPECIAL_EXACT = {'不规则变化', '问候与日常用语', '句型框架与常用搭配'}
SPECIAL_PREFIX = ('专有名词', '常用功能词', '同义表达：')


def is_special(n):
    return n in SPECIAL_EXACT or n.startswith(SPECIAL_PREFIX)


# ---------------------------------------------------------------- 域归属
# 每册：域 -> "词1,词2,..."（顺序无所谓，生成时按词表下标重排）
DOM = {}

# ---------------- 三上 pep-3-1（106）Meaning: Making friends / Different families
#                 Our animal friends / Plants around us / The colourful world
#                 Useful numbers
DOM['pep-3-1'] = {
    '交友与问候': 'name,nice,share,smile,listen,help,say,friend,good,Miss',
    '家庭成员': 'mum,dad,mother,father,'
                'sister,family,cousin,brother,baby,uncle,aunt',
    '身体部位': 'ear,hand,eye,mouth,arm',
    '宠物与动物': 'pet,dog,cat,fish,bird,rabbit,fox,zoo,panda,red panda,monkey,'
                  'tiger,elephant,lion,animal,giraffe,duck,bear',
    '植物与生长': 'farm,garden,air,need,sun,water,flower,grass,plant,tree,sea',
    '水果与食物': 'apple,banana,orange,grape,cake',
    '颜色': 'colour,green,red,blue,purple,brown,yellow,pink,white,black',
    '描述人与动物': 'cute,tall,fast,big,small,new',
    '数字与时间': 'one,two,three,four,five,six,seven,eight,nine,ten,o\'clock,old,year',
    '常用动词': 'make,cut,eat,give,draw,go',
    '常用词': 'me,them,some,can,have,like,school',
}

# ---------------- 三下 pep-3-2（113）Meaning: Meeting new people / My words and actions
#                 Tools and senses for learning / Healthy food / Old things
#                 Numbers in life
DOM['pep-3-2'] = {
    '人物与身份': 'teacher,student,girl,neighbour,boy,woman,man,Mr,classmate',
    '国家与国籍': 'UK,China,Canada,USA,English',
    '身体部位': 'body,leg,face,nose,tongue,tail',
    '描述人与动物': 'long,short,fat,thin,slow,colourful,cool',
    '学习用品': 'eraser,ruler,pen,pencil,book,bag,paper,computer',
    '感官与学习': 'see,smell,taste,hear,touch,learn,class,in class',
    '礼物与才艺': 'gift,picture,card,sing,dance,song',
    '玩具与旧物': 'doll,ball,boat,car,box,shelf,cap,map,piggy bank',
    '物品与方位': 'on,in,under,at,put,home',
    '食物与饮料': 'bread,egg,milk,noodle,juice,rice,meat,soup,candy,vegetable,fruit',
    '健康饮食': 'healthy,yummy,breakfast,plate',
    '常用动词': 'find,love,talk,keep',
    '时间与频率': 'today,after,time',
    '数字与时间': 'eleven,twelve,thirteen,fourteen,fifteen,sixteen,seventeen,'
                  'eighteen,nineteen,twenty',
    '常用词': 'where,from,about,who,her,these,all,or,much,also,very,'
              'has,still,right',
}

# 特殊主题（不进语义域表）。旧版 3-2 的「同义表达：祖母…」随词一起挪到 3-1。
SPECIAL_NEW = {
    'pep-3-1': {
        '同义表达：祖母、奶奶、祖父、爷爷': 'grandmother,grandma,grandfather,grandpa',
    },
    'pep-3-2': {
        '常用功能词（代词/冠词/助动词）': 'she,he,so',
    },
}

# ---------------- 四上 pep-4-1（123）Meaning: Helping at home / My friends
#                 Places we live in / Helping in the community
#                 The weather and us / Changing for the seasons
DOM['pep-4-1'] = {
    '家人与职业': 'job,doctor,farmer,nurse,worker,office worker,factory worker,'
                  'driver,police,police officer',
    '社区与职业': 'community,firefighter,cleaner,delivery worker,volunteer',
    '家庭杂务': 'chore,cook,clean,look after,sweep,floor,make the bed,bed,room',
    '情绪与状态': 'tired,busy,fun,best,bad,closed',
    '性格与外貌': 'strong,hair,kind,quiet,helpful,old',
    '人物与称谓': 'people,child,children,everyone,Ms,Mrs',
    '学校与游戏': 'PE,read,play,game,football,basketball,sport,playground,favourite',
    '城市与场所': 'park,hospital,shop,toilet,library,bus stop,bus,stop,place,Sydney',
    '天气': 'weather,sunny,hot,cold,windy,cloudy,rainy,snowy,cool,warm,rain',
    '时间与频率': 'now,then,always,afternoon,tomorrow',
    '季节与植物': 'season,winter,spring,summer,autumn,fall,leaf,snow,snowman',
    '服装': 'sweater,sock,wear,shirt,T-shirt,coat,dress,glove',
    '运动与技能': 'fly,kite,swim',
    '常用动词': 'take,take a walk,walk,get,get together,tell,speak,buy',
    '常用词': 'also,together,his,both,there,those,their,mine,whose,which,'
              'why,over,a lot of,important,photo,story,Chinese,film',
}

# ---------------- 四下 pep-4-2（113）Meaning: Class rules / Family rules
#                 Time for school / Going shopping / Farms and us / From farm to table
DOM['pep-4-2'] = {
    '规则与要求': 'rule,sorry,late,hurry up,ready,turn off,tidy,follow',
    '教室与设备': 'classroom,light,blackboard,desk,chair,wall,door,window,fan,TV',
    '课程与作业': 'music,art,maths,workbook,homework,word,study,newspaper',
    '房间与家具': 'bedroom,kitchen,living room,bathroom,house,dinner',
    '日常作息': 'get up,go to school,go home,go to bed,sleep,clock,minute,week',
    '学校场所': 'class,first,lunch,kid',
    '服装': 'trousers,pair,clothes,shorts,jacket,skirt,shoe,hat',
    '购物与价格': 'expensive,cheap,free,large,size,try on,take,list,dear,'
                  'sunglasses,beautiful,supermarket',
    '农场与动物': 'cow,horse,sheep,pig,chicken,bee,mouse,feed',
    '蔬菜与水果': 'tomato,carrot,potato,green bean',
    '农场劳动': 'pick,milk,can,a box of',
    '餐具': 'knife,fork,chopstick,bowl,spoon,clear the table,set the table,waste',
    '食物与味道': 'food,delicious,salad',
    '常用动词': 'wash,run,watch,hand out,think,feel,want,understand,by oneself,'
                'work,pass',
    '常用词': 'when,wet,safe,loud,hard,just,any,those,ad,helpful,over',
}

# ---------------- 五上 pep-5-1（120）Meaning: Different friends / My feelings
#                 Work and play / Healthy habits / Food we eat / Nature and us
DOM['pep-5-1'] = {
    '朋友与性格': 'team,player,lovely,clever,young,hard-working,wonderful,easy,star,both',
    '才艺与运动': 'jump,rope,piano,chess,ping-pong',
    '情绪与健康': 'sad,worried,excited,angry,afraid,wrong,matter,laugh',
    '健康习惯': 'habit,should,enough,rest,take care of,less,brush,tooth,teeth,'
                'twice,hour,flu,exercise',
    '星期与频率': 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday,'
                  'usually,sometimes,weekend,lesson,evening,night',
    '课程与作业': 'subject,front,project,centre,science,robot',
    '食物与饮料': 'hungry,beef,ice cream,little,dumpling,tea,hamburger',
    '季节与植物': 'coconut,seed,pull,stem,root,lotus,lake,round,interesting',
    '自然与乡村': 'world,different,way,river,nature,waterfall,forest,famous,'
                  'mountain,wind,trip,hotel',
    '天气': 'dangerous,heavy,close,umbrella,raincoat,worry,fine,fog,flood,fire',
    '常用动词': 'agree,finish,ask,move,start,answer,visit,stay,show,check,'
                'know,before,bring,go hiking',
    '常用词': 'him,parent,yours,because,then,if,free,else,house,phone,Mrs,'
              'Australia,grandparent',
}

# ---------------- 六上 pep-6-1（146）Meaning: Amazing places / Getting together
#                 Healthy life / Managing money well / Exploring space
#                 Energy, nature and us
DOM['pep-6-1'] = {
    '旅行与景点': 'climb,kilometre,gingerbread house,village,view,inspiring,bamboo,'
                  'pumpkin,restaurant,airport,New Zealand,'
                  'Hong Kong-Zhuhai-Macao Bridge,Paris,Eiffel Tower,'
                  'Terracotta Warriors,Jinggangshan Revolution Museum,the Red Army,'
                  'thousand',
    '聚会与活动': 'clay,paste,dress,gala,count down,marathon,race,run,cheer,'
                  'book fair,writer,judge,win,winner,exciting,as,marble',
    '身体健康': 'cold,ill,head,runny nose,soon,fever,cough,discuss,diet,stay up,'
                'cry,better,unhappy,glass',
    '零花钱': 'money,pocket money,save up,manage,difficult,sell,sale,goods,half',
    '生活服务': 'schoolbag,drink,service,haircut,microscope,lucky,ticket,jar,'
                'for example',
    '太空探索': 'planet,earth,Mars,moon,star,space,outer space,space station,'
                'satellite,rover,telescope,astronaut,spaceship,taikonaut,alien',
    '天空与大地': 'sky,daytime,cloud,sunrise,sunset,ocean,soil',
    '能源与环保': 'power,electricity,solar,energy,source,resource,run out,reduce,'
                  'reuse,unplug,air conditioner,heat,light,cool,change',
    '节约与环保': 'few,quick,shower,difference,drive,own,useful',
    '日常物品': 'market,bottle,top,side,type',
    '常用动词': 'was,send,go,see,eat,take,make,read,sing,wear,notice,wake,begin,'
                'call,add',
    '常用词': 'yesterday,later,ever,another,may,email,video,question,time,'
              'month,cloth,toothpaste,into,dry,dirty',
}

# 新域插在哪个旧域之后（None = 追加到末尾）
ANCHOR = {
    '交友与问候': '人物与身份',
    '家庭成员': '家庭成员',
    '宠物与动物': '动物伙伴',
    '植物与生长': '季节与植物',
    '水果与食物': '水果与购买',
    '描述人与动物': '描述人与动物',
    '数字与时间': '数字与时间',
    '感官与学习': '学习用品',
    '礼物与才艺': '才艺与运动',
    '玩具与旧物': '物品与方位',
    '健康饮食': '食物与味道',
    '食物与饮料': '饮料',
    '家人与职业': '家人与职业',
    '社区与职业': '职业',
    '家庭杂务': '日常活动',
    '情绪与状态': '变化与感受',
    '性格与外貌': '朋友与外貌',
    '人物与称谓': '人物与身份',
    '学校与游戏': '学校场所',
    '城市与场所': '城市与问路',
    '服装': '服装',
    '课程与作业': '课程与三餐',
    '房间与家具': '房间与家具',
    '学校场所': '学校场所',
    '购物与价格': '购物与常用词',
    '农场与动物': '农场与动物',
    '蔬菜与水果': '蔬菜',
    '农场劳动': '农场与动物',
    '餐具': '餐具',
    '食物与味道': '食物与味道',
    '朋友与性格': '朋友与外貌',
    '才艺与运动': '才艺与运动',
    '情绪与健康': '情绪与健康',
    '健康习惯': '作息与时间',
    '星期与频率': '星期与频率',
    '自然与乡村': '自然与乡村',
    '旅行与景点': '旅行与景点',
    '聚会与活动': '节日与庆祝',
    '身体健康': '身体与意外',
    '零花钱与购物': '数量与价格',
    '太空探索': '太空与探索',
    '能源与环保': '自然与乡村',
    '常用词': '常用词',
    '常用动词': '常用动词',
}


def norm(s):
    for a, b in {'\u2018': "'", '\u2019': "'", '\u02bc': "'",
                 '\u201c': '"', '\u201d': '"'}.items():
        s = s.replace(a, b)
    return s.strip().lower()


def load_tsv(path):
    order, pb = [], {}
    for line in open(path, encoding='utf-8'):
        line = line.rstrip('\n').lstrip('\ufeff')
        if not line.strip() or line.startswith('#'):
            continue
        p = line.split('\t')
        if len(p) < 2:
            continue
        d = p[0].strip()
        if d not in order:
            order.append(d)
        for tok in p[1].split(','):
            tok = tok.strip()
            if tok and '@' in tok:
                en, bk = [x.strip() for x in tok.split('@', 1)]
                pb[(norm(en), bk)] = d
    return order, pb


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--write', action='store_true')
    args = ap.parse_args()

    old_order, old_pb = load_tsv(TSV)
    data = json.load(open(JSON_PATH, encoding='utf-8'))
    json_books = {b['id']: b for b in data['books']}

    # 各册词表（顺序 = 课本顺序）
    words = {}
    for bid in NEW_BOOKS:
        words[bid] = [l.rstrip('\n').split('\t')[0].strip()
                      for l in open(os.path.join(NEW, f'{bid}.txt'), encoding='utf-8')
                      if '\t' in l]
    for bid in ('pep-5-2', 'pep-6-2'):
        words[bid] = [w[0] for t in json_books[bid]['themes'] for w in t['words']]

    # 五下 / 六下：沿用旧表；特殊主题里的词不需要进 TSV
    special_words = {}
    for bid in ('pep-5-2', 'pep-6-2'):
        s = set()
        for t in json_books[bid]['themes']:
            if is_special(t['name']):
                s.update(norm(w[0]) for w in t['words'])
        special_words[bid] = s

    mapping = {}           # (normword, book) -> domain
    problems = []
    special_new = {bid: {norm(w) for s in dd.values() for w in s.split(',')}
                   for bid, dd in SPECIAL_NEW.items()}
    for bid in NEW_BOOKS:
        idx = {}
        for d, s in DOM[bid].items():
            for w in s.split(','):
                w = w.strip()
                if not w:
                    continue
                k = norm(w)
                if k in idx:
                    problems.append(f'{bid}: 重复归域 {w} -> {idx[k]} / {d}')
                idx[k] = d
                mapping[(k, bid)] = d
        missing = [w for w in words[bid]
                   if norm(w) not in idx and norm(w) not in special_new.get(bid, set())]
        extra = [w for w in idx if norm(w) not in {norm(x) for x in words[bid]}]
        if missing:
            problems.append(f'{bid}: 未归域 {len(missing)} 词 -> {", ".join(missing)}')
        if extra:
            problems.append(f'{bid}: 多出（词表里没有）{len(extra)} -> {", ".join(sorted(extra))}')
    for bid in ('pep-5-2', 'pep-6-2'):
        for w in words[bid]:
            k = norm(w)
            if k in special_words[bid]:
                continue
            d = old_pb.get((k, bid))
            if not d:
                problems.append(f'{bid}: 旧表缺域 {w}')
            else:
                mapping[(k, bid)] = d

    # 每册每域 ≥3
    per = {}
    for (k, bid), d in mapping.items():
        per.setdefault(bid, {}).setdefault(d, 0)
        per[bid][d] += 1
    for bid, dd in per.items():
        bad = [(d, n) for d, n in dd.items() if n < 3]
        if bad:
            problems.append(f'{bid}: 域不足 3 词 -> {bad}')

    # 域顺序
    #   A 段：五下/六下用不到的域 → 按「首次出现在哪一册第几个词」排（约等于课本进度顺序）
    #   B 段：五下/六下用到的域 → 保持旧表相对顺序（这两册的主题顺序/关卡编号因此完全不变）
    used = {d for d in mapping.values()}
    keep_b = {d for (k, bid), d in mapping.items() if bid in ('pep-5-2', 'pep-6-2')}
    first_pos = {}
    for bi, bid in enumerate(BOOK_ORDER):
        for pi, w in enumerate(words[bid]):
            d = mapping.get((norm(w), bid))
            if d and d not in first_pos:
                first_pos[d] = (bi, pi)
    part_a = sorted((d for d in used if d not in keep_b),
                    key=lambda d: first_pos.get(d, (99, 999)))
    part_b = [d for d in old_order if d in keep_b]
    part_b += [d for d in used if d in keep_b and d not in part_b]
    order = part_a + part_b

    print('=' * 78)
    for bid in BOOK_ORDER:
        dd = per.get(bid, {})
        print(f'{bid}  {len(words[bid]):>3} 词  域 {len(dd):>2}  '
              + '  '.join(f'{d}({n})' for d, n in
                          sorted(dd.items(), key=lambda x: order.index(x[0]) if x[0] in order else 999)))
    print('=' * 78)
    if problems:
        print('!! 问题:')
        for p in problems:
            print('   ' + p)
        if not args.write:
            return 1

    # 输出
    rows = []
    for d in order:
        toks = []
        for bid in BOOK_ORDER:
            for w in words[bid]:
                if mapping.get((norm(w), bid)) == d:
                    toks.append(f'{w}@{bid}')
        if toks:
            rows.append((d, ','.join(toks)))

    body = ['# 人教版小学（三上~六下）语义主题表 —— 小学唯一真相',
            '# 格式：主题名<TAB>英文@册id,英文@册id,...',
            '# 特殊主题（常用功能词* / 不规则变化 / 同义表达：*）不入表，由构建脚本原样保留。',
            '# 域顺序 = 行序；域内词序 = 课本词表顺序。',
            '# ★ 2024 修订版：三上~六上 6 册已按新教材重划，五下/六下仍是 2013 审定版（未动）。',
            '']
    body += [f'{d}\t{t}' for d, t in rows]
    out = '\n'.join(body) + '\n'
    if args.write:
        open(TSV, 'w', encoding='utf-8').write(out)
        print(f'\n已写出 {TSV}  （{len(rows)} 个域，{len(mapping)} 条词@册）')
    else:
        print(f'\n[预览] {len(rows)} 个域，{len(mapping)} 条词@册（未写文件）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
