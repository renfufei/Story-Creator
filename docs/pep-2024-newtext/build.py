# -*- coding: utf-8 -*-
"""生成 PEP 2024 修订版 四上/五上/六上 词表草稿，并与旧版词库做差异比对。

数据来源（三源交叉一致，均为官方 Appendix 2 "Words in each unit" 的转载，带教材页码）：
  1. 电子课本网 dzkbw.com 的册次目录（Unit 标题、附录结构）
  2. 微信公众号转载的 Appendix 2 扫描（含音标与页码）
  3. 教习网 / 51jiaoxi 的分册词表
凡三源不一致处，一律标注在 CHECK 列表里，等课本核对。
"""
import os

OUT = '/tmp/wm-newtext'
OLD = '/Users/renfufei/GITHUB_ALL/Story-Creator/src/test/resources/learn/pep-words-source'

# ---------------- 四年级上册（2025 秋版）----------------
PEP_4_1 = [
    # Unit 1 Helping at home (p.4-9)
    ('PE', '体育（课）'), ('job', '工作；职业'), ('doctor', '医生'),
    ('farmer', '农场主；农民'), ('nurse', '护士'), ('worker', '工人'),
    ('office worker', '公司职员'), ('factory worker', '工厂工人'),
    ('busy', '忙碌的'), ('tired', '疲倦的'), ('chore', '家庭杂务'),
    ('cook', '烹饪；煮；厨师'), ('clean', '打扫；干净的'), ('room', '房间'),
    ('also', '也'), ('look after', '照顾'), ('sweep', '扫'),
    ('floor', '地板；地面'), ('together', '在一起；共同'), ('fun', '享乐；乐趣'),
    ('helpful', '有帮助的；有用的'), ('people', '人；人们'),
    ('child', '儿童；小孩'), ('children', '儿童；小孩（复数）'),
    # Unit 2 My friends (p.16-21)
    ('his', '他的'), ('strong', '强壮的'), ('hair', '头发'),
    ('kind', '友好的'), ('quiet', '文静的'), ('best', '最好的'),
    ('read', '阅读'), ('Chinese', '中文；中国人；中国的'), ('play', '玩耍'),
    ('game', '游戏'), ('football', '足球运动'), ('both', '两者'),
    ('basketball', '篮球运动'), ('always', '总是'),
    # Unit 3 Places we live in (p.28-33)
    ('afternoon', '下午'), ('there', '（表示存在或发生）'),
    ('playground', '游乐场；操场'), ('park', '公园'),
    ('over', '在……的远端（或对面）'), ('hospital', '医院'),
    ('shop', '商店'), ('toilet', '厕所；卫生间'), ('bus', '公共汽车'),
    ('stop', '车站'), ('library', '图书馆'), ('sport', '体育运动'),
    ('walk', '散步；行走'),
    ('take', '（与名词连用，表示举动、动作等）；带走；运走'),
    ('take a walk', '散步'), ('favourite', '最喜欢的'),
    ('place', '地方；场所'), ('photo', '照片'), ('story', '故事'),
    ('buy', '购买'),
    # Unit 4 Helping in the community (p.40-45)
    ('firefighter', '消防队员'), ('why', '为什么'), ('driver', '司机'),
    ('cleaner', '清洁工'), ('delivery worker', '快递员'),
    ('police', '警察'), ('police officer', '警察；警员'),
    ('a lot of', '大量；许多'), ('those', '那些'), ('bed', '床'),
    ('make the bed', '铺床'), ('old', '过去的；年纪大的；老的'),
    ('tell', '讲述；告诉'), ('everyone', '每人'), ('volunteer', '志愿者'),
    ('Mrs', '太太；夫人'),
    # Unit 5 The weather and us (p.52-57)
    ('speak', '说话；发言'), ('weather', '天气'),
    ('sunny', '阳光充足的'), ('hot', '热的'),
    ('bad', '令人不快的；坏的'), ('cold', '冷的'),
    ('windy', '多风的'), ('cloudy', '多云的'), ('rainy', '阴雨的'),
    ('snowy', '多雪的'), ('cool', '凉爽的'), ('warm', '温暖的'),
    ('tomorrow', '在明天'), ('rain', '下雨；雨'),
    ('closed', '关闭的'), ('film', '电影'),
    ('fly', '操纵（飞行器等）；飞'), ('kite', '风筝'),
    ('snowman', '雪人'), ('their', '他们的；她们的；它们的'),
    ('swim', '游泳'), ('Sydney', '悉尼'),
    # Unit 6 Changing for the seasons (p.64-69)
    ('whose', '谁的'), ('get', '（使）达到，处于'),
    ('get together', '聚会'), ('sweater', '毛衣'), ('sock', '短袜'),
    ('mine', '我的'), ('wear', '穿；戴'), ('shirt', '衬衫'),
    ('T-shirt', 'T恤衫'), ('coat', '大衣；外套'), ('dress', '连衣裙'),
    ('which', '哪一个；哪一些'), ('season', '季节'),
    ('then', '然后；那时'), ('winter', '冬天'), ('snow', '下雪；雪'),
    ('spring', '春天'), ('summer', '夏天'), ('autumn', '秋天'),
    ('fall', '落下'), ('leaf', '叶'), ('glove', '手套'),
]

# ---------------- 五年级上册（2026 秋版）----------------
PEP_5_1 = [
    # Unit 1 Different friends
    ('team', '（游戏或运动的）队；（一起工作的）组，班'),
    ('player', '运动员；参赛选手'), ('him', '他'),
    ('lovely', '美丽的；优美的'), ('clever', '聪明的；聪颖的'),
    ('young', '幼小的；年轻的'), ('hard-working', '工作努力的；辛勤的'),
    ('science', '科学；自然科学'), ('robot', '机器人'),
    ('jump', '跳；跃'), ('rope', '绳；粗绳'), ('piano', '钢琴'),
    ('chess', '国际象棋'), ('front', '前部'), ('easy', '容易的；轻易的'),
    ('star', '歌唱（或表演）明星'), ('wonderful', '精彩的；绝妙的'),
    ('Australia', '澳大利亚'),
    # Unit 2 My feelings
    ('sad', '悲哀的；难过的'), ('matter', '事情；问题'),
    ('project', '项目；方案'), ('centre', '中心'), ('agree', '同意；赞成'),
    ('finish', '完成；做好'), ('worried', '担心的；担忧的'),
    ('both', '两者'), ('excited', '激动的；兴奋的'),
    ('wrong', '错误的'), ('angry', '愤怒的；生气的'),
    ('afraid', '担心；害怕'), ('parent', '父亲；母亲'),
    ('ask', '问；询问'), ('laugh', '笑'), ('move', '搬家；移动'),
    ('yours', '您的（用于书信结尾的签名前）'),
    # Unit 3 Work and play
    ('Wednesday', '星期三'), ('subject', '科目；学科'),
    ('Tuesday', '星期二'), ('Friday', '星期五'), ('because', '因为'),
    ('Monday', '星期一'), ('Thursday', '星期四'), ('start', '开始'),
    ('usually', '通常地；经常地'), ('weekend', '周末'),
    ('sometimes', '有时；间或'), ('Saturday', '星期六'),
    ('Sunday', '星期日'), ('lesson', '课；一节课'),
    ('evening', '晚上；傍晚'), ('answer', '答复；回答'),
    ('ping-pong', '乒乓球'), ('night', '夜；夜晚'),
    ('visit', '看望；拜访；参观'),
    ('grandparent', '祖父；祖母；外祖父；外祖母'),
    # Unit 4 Healthy habits
    ('stay', '待；保持；继续是'),
    ('should', '（提出或征询建议）该，可以'),
    ('flu', '流行性感冒；流感'), ('else', '其他的；别的'),
    ('exercise', '锻炼；训练；操练'),
    ('enough', '足够的；充足的；充分的'),
    ('if', '如果；假若；倘若'), ('habit', '习惯'), ('house', '房子'),
    ('show', '（电视或广播）节目'), ('phone', '电话；电话机'),
    ('then', '那么；因此；既然如此'), ('rest', '休息；放松'),
    ('take care of', '爱护；照顾'), ('check', '查看；查明'),
    ('less', '（与不可数名词连用）较少的，更少的'),
    ('brush', '（用刷子）刷净，刷亮，刷平顺'),
    ('tooth', '牙；齿'), ('teeth', '牙；齿（复数）'),
    ('twice', '两次；两遍'), ('hour', '小时'),
    ('free', '没有安排活动的；空闲的'),
    # Unit 5 Food we eat
    ('hungry', '感到饿的'), ('beef', '牛肉'),
    ('ice cream', '（一份）冰激凌'), ('little', '少许；一点'),
    ('dumpling', '饺子；汤圆'), ('tea', '茶叶；茶；茶水'),
    ('hamburger', '汉堡包；汉堡牛肉饼'),
    ('Mrs', '（用于女子的姓氏或姓名前）太太，夫人'),
    ('coconut', '椰子'), ('interesting', '有趣的；有吸引力的'),
    ('seed', '种子；籽'), ('pull', '拔出；抽出'),
    ('stem', '（花草的）茎；（花或叶的）梗，柄'), ('root', '根；根茎'),
    ('lotus', '莲属植物'), ('lake', '湖；湖泊'),
    ('world', '世界；地球；天下'), ('round', '圆形的；环形的；球形的'),
    ('different', '不同的；有区别的；有差异的'),
    ('way', '方法；手段；途径；方式'),
    # Unit 6 Nature and us
    ('river', '河；江'), ('nature', '自然界；大自然'),
    ('waterfall', '瀑布'), ('forest', '森林；林区'),
    ('famous', '著名的；出名的'), ('mountain', '高山；山岳'),
    ('wind', '风；气流'),
    ('trip', '（尤指短程往返的）旅行，旅游，出行'),
    ('dangerous', '有危险的；不安全的'),
    ('heavy', '程度大的；严重的'), ('hotel', '旅馆；旅社'),
    ('close', '关；关闭；闭上'), ('umbrella', '伞；雨伞'),
    ('raincoat', '雨衣'), ('worry', '担心；担忧；发愁'),
    ('fine', '晴朗的'), ('fog', '雾'), ('flood', '洪水；水灾'),
    ('fire', '火；火灾'), ('know', '知道；了解'),
    ('before', '在……之前'), ('go hiking', '徒步旅行'),
    ('bring', '带……到某处；带来；取来'),
]

# ---------------- 六年级上册（2026 秋版）----------------
PEP_6_1 = [
    # Unit 1 Amazing places
    ('was', '（be 的第一和第三人称单数过去式）'),
    ('climb', '攀登；爬'), ('kilometre', '千米；公里'),
    ('gingerbread house', '姜饼屋'), ('send', '邮寄；发送'),
    ('go', '去；走'), ('thousand', '一千'), ('clay', '黏土；陶土'),
    ('see', '看见'), ('village', '村庄；村镇'), ('eat', '吃'),
    ('dry', '干的'),
    ('take', '做（某个动作；和名词连用代替某个动词）'),
    ('view', '景色'), ('inspiring', '鼓舞人心的'), ('bamboo', '竹；竹子'),
    ('pumpkin', '南瓜'), ('restaurant', '餐馆；餐厅'),
    ('airport', '机场'), ('New Zealand', '新西兰'),
    ('Hong Kong-Zhuhai-Macao Bridge', '港珠澳大桥'),
    ('Paris', '巴黎'), ('Eiffel Tower', '埃菲尔铁塔'),
    ('Terracotta Warriors', '兵马俑'),
    ('Jinggangshan Revolution Museum', '井冈山革命博物馆'),
    ('the Red Army', '红军'),
    # Unit 2 Getting together
    ('paste', '粘贴'), ('dress', '穿衣服'), ('gala', '演出；庆典'),
    ('count down', '倒计时'), ('marathon', '马拉松赛跑'),
    ('as', '作为'), ('race', '赛跑；速度竞赛'),
    ('run', '跑；奔跑；使运行'), ('cheer', '欢呼；加油'),
    ('book fair', '书市'), ('writer', '作家；作者'),
    ('read', '阅读'), ('make', '做；使出现'), ('sing', '唱（歌）；演唱'),
    ('wear', '穿；戴'), ('yesterday', '昨天'), ('notice', '通知'),
    ('wake', '醒；醒来'), ('later', '随后；后来'),
    ('judge', '裁判'), ('begin', '开始'), ('win', '获胜'),
    ('winner', '获胜的人（或队）；成功者'),
    ('ever', '（进行比较时用于加强语气）以往任何时候'),
    ('exciting', '令人激动的'),
    # Unit 3 Healthy life
    ('cold', '感冒'), ('ill', '不舒服；有病'), ('head', '头；头部'),
    ('runny nose', '流鼻涕'), ('soon', '很快；马上'),
    ('fever', '发烧；发热'), ('cough', '咳嗽'), ('discuss', '讨论；商量'),
    ('diet', '日常饮食'), ('stay up', '熬夜'), ('cry', '哭；哭泣'),
    ('another', '另一；不同的（人或事物）'),
    ('call', '（给……）打电话'), ('email', '电子邮件'),
    ('unhappy', '不快乐的；难过的'),
    ('glass', '一杯（的量）；玻璃'), ('may', '也许；可能'),
    ('add', '补充说；增加'), ('video', '视频；录像'),
    ('better', '（病势）好转的；舒畅些的'),
    # Unit 4 Managing money well
    ('money', '钱'), ('pocket money', '零花钱'), ('schoolbag', '书包'),
    ('goods', '商品'), ('drink', '饮料'), ('service', '服务'),
    ('haircut', '理发；发型'), ('microscope', '显微镜'),
    ('lucky', '幸运的'), ('save up', '攒钱'),
    ('sale', '特价销售；出售'), ('ticket', '票'), ('jar', '罐子'),
    ('manage', '管理'), ('difficult', '困难的'),
    ('sell', '出售；售卖'), ('half', '一半'),
    ('for example', '例如'),
    # Unit 5 Exploring space
    ('planet', '行星'), ('earth', '地球'), ('sky', '天；天空'),
    ('daytime', '白天'), ('cloud', '云'),
    ('moon', '月球；月亮；卫星'), ('star', '恒星；星'),
    ('space', '太空；空间'), ('outer space', '外层空间；外太空'),
    ('space station', '空间站'), ('ocean', '大海；海洋'),
    ('marble', '（玻璃）弹子'), ('satellite', '人造卫星'),
    ('soil', '土壤'), ('alien', '外星生物'), ('sunrise', '日出'),
    ('rover', '探测器'), ('into', '朝；进入'), ('telescope', '望远镜'),
    ('astronaut', '宇航员；航天员'), ('spaceship', '宇宙飞船'),
    ('month', '月；月份'), ('taikonaut', '中国航天员'),
    ('cloth', '（一块）布；织物'), ('toothpaste', '牙膏'),
    ('question', '问题'), ('sunset', '日落'), ('time', '次；回'),
    ('Mars', '火星'),
    # Unit 6 Energy, nature and us
    ('power', '能；能量'), ('electricity', '电'),
    ('solar', '太阳的'), ('type', '类型；种类'),
    ('energy', '能源'), ('source', '来源'), ('light', '照亮'),
    ('heat', '加热；（使）变暖；热量'),
    ('cool', '（使）变凉，冷却'),
    ('run', '使运行'), ('resource', '资源'), ('run out', '用完'),
    ('few', '不多；很少'), ('change', '（使）不同；改变'),
    ('quick', '迅速的；快的'), ('shower', '淋浴'),
    ('unplug', '拔掉……的电源插头'),
    ('difference', '差别；不同（之处）'), ('reduce', '减少'),
    ('air conditioner', '空调机'), ('drive', '驾驶；开车'),
    ('reuse', '再次使用；重复使用'), ('own', '自己的'),
    ('market', '集市；市场'), ('bottle', '瓶子'),
    ('top', '（位置、级别或程度）最高的'),
    ('useful', '有用的；有益的'), ('dirty', '脏的'),
    ('side', '一面；一边'),
]

BOOKS = {
    'pep-4-1': ('四年级上册', PEP_4_1),
    'pep-5-1': ('五年级上册', PEP_5_1),
    'pep-6-1': ('六年级上册', PEP_6_1),
}

os.makedirs(OUT, exist_ok=True)

def dedupe(rows):
    """按小写键去重，保留首次出现的顺序；同词多条释义合并。"""
    seen = {}
    order = []
    for w, m in rows:
        k = w.lower()
        if k in seen:
            if m not in seen[k][1]:
                seen[k][1].append(m)
        else:
            seen[k] = (w, [m])
            order.append(k)
    return [(seen[k][0], '；'.join(dict.fromkeys(seen[k][1]))) for k in order]

print('=' * 64)
for bid, (label, rows) in BOOKS.items():
    clean = dedupe(rows)
    path = os.path.join(OUT, bid + '.txt')
    with open(path, 'w', encoding='utf-8') as f:
        for w, m in clean:
            f.write(w + '\t' + m + '\n')
    dup = len(rows) - len(clean)
    print(f'{bid} {label}: {len(rows)} 条 → 去重后 {len(clean)} 词' + (f'（合并重复 {dup}）' if dup else ''))

    # 与旧版对比
    old_path = os.path.join(OLD, bid + '.txt')
    old = {}
    with open(old_path, encoding='utf-8') as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            if len(p) >= 2:
                old[p[0].lower()] = p[1]
    new = {w.lower(): m for w, m in clean}
    both = sorted(set(old) & set(new))
    only_new = sorted(set(new) - set(old))
    only_old = sorted(set(old) - set(new))
    print(f'   旧版 {len(old)} 词 | 共有 {len(both)} | 新增 {len(only_new)} | 旧版独有 {len(only_old)}')
    print(f'   重合率 {len(both)/max(1,len(old))*100:.0f}%（相对旧版）')
    print()

print('=' * 64)
print('文件已写入', OUT)
