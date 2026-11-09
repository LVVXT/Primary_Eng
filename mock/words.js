/**
 * mock/words.js —— 词汇库（模拟数据，1~6 级）
 *
 * 字段说明（元组顺序）：
 *   0 word    单词
 *   1 cn      中文释义
 *   2 pos     词性
 *   3 us      美式音标
 *   4 uk      英式音标
 *   5 en      英文例句
 *   6 cnS     例句翻译
 *   7 freq    频率：high / mid / low
 *   8 unit    教材单元
 *   9 roots   词根词缀（可选）：{ parts:[{t,y,m}], logic:'推导逻辑' }
 *
 * 说明：级别（level）已由教研审核确认，直接写入；难度分由 utils/level.js 估算，
 *      P10 分级配置页可实时重算，保证「规则可解释、可调、可复现」（PRD 6.1）。
 */

const BOOKS = [
  {
    level: 1,
    title: '启蒙核心词',
    book: '三年级上册',
    desc: '身边事物、颜色、家庭成员',
    words: [
      ['apple', '苹果', 'n.', '/ˈæp.əl/', '/ˈæp.əl/', 'I eat an apple every morning.', '我每天早上吃一个苹果。', 'high', '三上 U1'],
      ['cat', '猫', 'n.', '/kæt/', '/kæt/', 'The cat is sleeping on the sofa.', '猫正在沙发上睡觉。', 'high', '三上 U1'],
      ['dog', '狗', 'n.', '/dɔːɡ/', '/dɒɡ/', 'My dog can run very fast.', '我的狗跑得很快。', 'high', '三上 U1'],
      ['book', '书', 'n.', '/bʊk/', '/bʊk/', 'This book is about animals.', '这本书是关于动物的。', 'high', '三上 U2'],
      ['red', '红色的', 'adj.', '/red/', '/red/', 'She is wearing a red coat.', '她穿着一件红色的外套。', 'high', '三上 U2'],
      ['milk', '牛奶', 'n.', '/mɪlk/', '/mɪlk/', 'I drink milk before bed.', '我睡前喝牛奶。', 'high', '三上 U3'],
      ['egg', '鸡蛋', 'n.', '/eɡ/', '/eɡ/', 'There are two eggs in the box.', '盒子里有两个鸡蛋。', 'high', '三上 U3'],
      ['pen', '钢笔', 'n.', '/pen/', '/pen/', 'Can I borrow your pen?', '我能借你的钢笔吗？', 'high', '三上 U2'],
      ['bag', '书包', 'n.', '/bæɡ/', '/bæɡ/', 'My bag is too heavy today.', '我的书包今天太重了。', 'high', '三上 U2'],
      ['cake', '蛋糕', 'n.', '/keɪk/', '/keɪk/', 'We made a cake for Mum.', '我们给妈妈做了一个蛋糕。', 'high', '三上 U4'],
      ['fish', '鱼', 'n.', '/fɪʃ/', '/fɪʃ/', 'The fish is swimming in the water.', '鱼在水里游。', 'high', '三上 U4'],
      ['blue', '蓝色的', 'adj.', '/bluː/', '/bluː/', 'The sky is blue and clear.', '天空湛蓝清澈。', 'high', '三上 U2']
    ]
  },
  {
    level: 2,
    title: '校园生活词',
    book: '三年级下册',
    desc: '学校、食物、动物、情绪',
    words: [
      ['banana', '香蕉', 'n.', '/bəˈnæn.ə/', '/bəˈnɑː.nə/', 'Monkeys like eating bananas.', '猴子喜欢吃香蕉。', 'high', '三下 U2'],
      ['pencil', '铅笔', 'n.', '/ˈpen.səl/', '/ˈpen.səl/', 'Please write with a pencil.', '请用铅笔书写。', 'high', '三下 U1'],
      ['teacher', '教师', 'n.', '/ˈtiː.tʃɚ/', '/ˈtiː.tʃə/', 'Our teacher tells us a story.', '我们的老师给我们讲了一个故事。', 'high', '三下 U1'],
      ['school', '学校', 'n.', '/skuːl/', '/skuːl/', 'I walk to school with my sister.', '我和姐姐走路去学校。', 'high', '三下 U1'],
      ['water', '水', 'n.', '/ˈwɑː.t̬ɚ/', '/ˈwɔː.tə/', 'Please give me a glass of water.', '请给我一杯水。', 'high', '三下 U3'],
      ['orange', '橙子', 'n.', '/ˈɔːr.ɪndʒ/', '/ˈɒr.ɪndʒ/', 'This orange is sweet and juicy.', '这个橙子又甜又多汁。', 'high', '三下 U2'],
      ['rabbit', '兔子', 'n.', '/ˈræb.ɪt/', '/ˈræb.ɪt/', 'The rabbit has two long ears.', '兔子有两只长耳朵。', 'high', '三下 U4'],
      ['window', '窗户', 'n.', '/ˈwɪn.doʊ/', '/ˈwɪn.dəʊ/', 'Open the window, please.', '请打开窗户。', 'mid', '三下 U5'],
      ['family', '家庭', 'n.', '/ˈfæm.əl.i/', '/ˈfæm.əl.i/', 'My family has four people.', '我家有四口人。', 'high', '三下 U5'],
      ['happy', '快乐的', 'adj.', '/ˈhæp.i/', '/ˈhæp.i/', 'I am happy to see you again.', '再次见到你我很开心。', 'high', '三下 U6'],
      ['bread', '面包', 'n.', '/bred/', '/bred/', 'He eats bread for breakfast.', '他早餐吃面包。', 'mid', '三下 U3'],
      ['tiger', '老虎', 'n.', '/ˈtaɪ.ɡɚ/', '/ˈtaɪ.ɡə/', 'The tiger is running in the forest.', '老虎在森林里奔跑。', 'mid', '三下 U4']
    ]
  },
  {
    level: 3,
    title: '场景拓展词',
    book: '四年级上册',
    desc: '天气、场所、时间、自然',
    words: [
      ['umbrella', '雨伞', 'n.', '/ʌmˈbrel.ə/', '/ʌmˈbrel.ə/', "Don't forget your umbrella today.", '今天别忘了带伞。', 'mid', '四上 U3', {
        parts: [{ t: 'umbr', y: 'root', m: '阴影' }, { t: 'ella', y: 'suffix', m: '小物件' }],
        logic: '遮出阴影的小物件 → 雨伞'
      }],
      ['dinosaur', '恐龙', 'n.', '/ˈdaɪ.nə.sɔːr/', '/ˈdaɪ.nə.sɔː/', 'The dinosaur lived millions of years ago.', '恐龙生活在数百万年前。', 'low', '四上 U4', {
        parts: [{ t: 'dino', y: 'prefix', m: '可怕的' }, { t: 'saur', y: 'root', m: '蜥蜴' }],
        logic: '可怕的蜥蜴 → 恐龙'
      }],
      ['elephant', '大象', 'n.', '/ˈel.ə.fənt/', '/ˈel.ɪ.fənt/', 'An elephant can drink a lot of water.', '大象能喝很多水。', 'mid', '四上 U4', {
        parts: [{ t: 'eleph', y: 'root', m: '象' }, { t: 'ant', y: 'suffix', m: '名词后缀' }],
        logic: '象 + 名词后缀 → 大象'
      }],
      ['breakfast', '早餐', 'n.', '/ˈbrek.fəst/', '/ˈbrek.fəst/', 'Breakfast is ready at seven.', '早餐七点准备好。', 'high', '四上 U6', {
        parts: [{ t: 'break', y: 'prefix', m: '打破' }, { t: 'fast', y: 'root', m: '禁食' }],
        logic: '打破一夜的禁食 → 早餐'
      }],
      ['library', '图书馆', 'n.', '/ˈlaɪ.brer.i/', '/ˈlaɪ.brər.i/', 'We read books in the library.', '我们在图书馆看书。', 'mid', '四上 U5', {
        parts: [{ t: 'libr', y: 'root', m: '书' }, { t: 'ary', y: 'suffix', m: '场所' }],
        logic: '放书的地方 → 图书馆'
      }],
      ['playground', '操场', 'n.', '/ˈpleɪ.ɡraʊnd/', '/ˈpleɪ.ɡraʊnd/', 'The children are playing on the playground.', '孩子们在操场上玩。', 'mid', '四上 U5', {
        parts: [{ t: 'play', y: 'prefix', m: '玩耍' }, { t: 'ground', y: 'root', m: '场地' }],
        logic: '玩耍的场地 → 操场'
      }],
      ['holiday', '假期', 'n.', '/ˈhɑː.lə.deɪ/', '/ˈhɒl.ə.deɪ/', 'We go to the beach on holiday.', '假期我们去海边。', 'mid', '四上 U6', {
        parts: [{ t: 'holi', y: 'root', m: '神圣的' }, { t: 'day', y: 'root', m: '日子' }],
        logic: '神圣的日子 → 不用上学的日子 → 假期'
      }],
      ['weather', '天气', 'n.', '/ˈweð.ɚ/', '/ˈweð.ə/', 'The weather is fine today.', '今天天气很好。', 'mid', '四上 U3'],
      ['river', '河流', 'n.', '/ˈrɪv.ɚ/', '/ˈrɪv.ə/', 'A small river runs through the village.', '一条小河穿过村庄。', 'mid', '四上 U4'],
      ['mountain', '山', 'n.', '/ˈmaʊn.tən/', '/ˈmaʊn.tɪn/', 'We climbed the mountain last Sunday.', '上周日我们爬了山。', 'mid', '四上 U4'],
      ['kitchen', '厨房', 'n.', '/ˈkɪtʃ.ən/', '/ˈkɪtʃ.ɪn/', 'Mum is cooking in the kitchen.', '妈妈正在厨房做饭。', 'mid', '四上 U5'],
      ['birthday', '生日', 'n.', '/ˈbɝːθ.deɪ/', '/ˈbɜːθ.deɪ/', 'Today is my birthday.', '今天是我的生日。', 'high', '四上 U1', {
        parts: [{ t: 'birth', y: 'root', m: '出生' }, { t: 'day', y: 'root', m: '日子' }],
        logic: '出生的日子 → 生日'
      }]
    ]
  },
  {
    level: 4,
    title: '读写进阶词',
    book: '五年级上册',
    desc: '旅行、饮食、交流、时间',
    words: [
      ['adventure', '冒险', 'n.', '/ədˈven.tʃɚ/', '/ədˈven.tʃə/', 'The trip was a great adventure.', '这次旅行是一次伟大的冒险。', 'mid', '五上 U3'],
      ['delicious', '美味的', 'adj.', '/dɪˈlɪʃ.əs/', '/dɪˈlɪʃ.əs/', 'The soup smells delicious.', '这汤闻起来很香。', 'mid', '五上 U2'],
      ['hospital', '医院', 'n.', '/ˈhɑː.spɪ.t̬əl/', '/ˈhɒs.pɪ.təl/', 'My aunt works in a hospital.', '我姑姑在医院工作。', 'mid', '五上 U4'],
      ['important', '重要的', 'adj.', '/ɪmˈpɔːr.t̬ənt/', '/ɪmˈpɔː.tənt/', 'It is important to be on time.', '守时很重要。', 'mid', '五上 U5', {
        parts: [{ t: 'im', y: 'prefix', m: '向内' }, { t: 'port', y: 'root', m: '搬运' }, { t: 'ant', y: 'suffix', m: '形容词后缀' }],
        logic: '需要搬进来的 → 有分量的 → 重要的'
      }],
      ['journey', '旅程', 'n.', '/ˈdʒɝː.ni/', '/ˈdʒɜː.ni/', 'The journey took three hours.', '这段旅程花了三个小时。', 'mid', '五上 U3'],
      ['message', '消息', 'n.', '/ˈmes.ɪdʒ/', '/ˈmes.ɪdʒ/', 'I left a message for you.', '我给你留了一条消息。', 'mid', '五上 U5'],
      ['necklace', '项链', 'n.', '/ˈnek.ləs/', '/ˈnek.ləs/', 'She wears a silver necklace.', '她戴着一条银项链。', 'low', '五上 U2'],
      ['October', '十月', 'n.', '/ɑːkˈtoʊ.bɚ/', '/ɒkˈtəʊ.bə/', 'October is my favourite month.', '十月是我最喜欢的月份。', 'mid', '五上 U6'],
      ['question', '问题', 'n.', '/ˈkwes.tʃən/', '/ˈkwes.tʃən/', 'May I ask you a question?', '我可以问你一个问题吗？', 'mid', '五上 U5'],
      ['restaurant', '餐馆', 'n.', '/ˈres.tə.rɑːnt/', '/ˈres.trɒnt/', 'We had dinner at a small restaurant.', '我们在一家小餐馆吃晚饭。', 'mid', '五上 U2'],
      ['sandwich', '三明治', 'n.', '/ˈsæn.wɪtʃ/', '/ˈsæn.wɪtʃ/', 'I made a sandwich for lunch.', '我午饭做了一个三明治。', 'mid', '五上 U2'],
      ['together', '一起', 'adv.', '/təˈɡeð.ɚ/', '/təˈɡeð.ə/', "Let's finish the work together.", '让我们一起完成这项工作。', 'high', '五上 U1']
    ]
  },
  {
    level: 5,
    title: '语篇理解词',
    book: '六年级上册',
    desc: '环境、科学、社会、态度',
    words: [
      ['celebrate', '庆祝', 'v.', '/ˈsel.ə.breɪt/', '/ˈsel.ɪ.breɪt/', 'We celebrate the Spring Festival with family.', '我们和家人一起庆祝春节。', 'mid', '六上 U1'],
      ['comfortable', '舒适的', 'adj.', '/ˈkʌm.fɚ.t̬ə.bəl/', '/ˈkʌm.fə.tə.bəl/', 'This chair is very comfortable.', '这把椅子很舒服。', 'mid', '六上 U2', {
        parts: [{ t: 'com', y: 'prefix', m: '共同、加强' }, { t: 'fort', y: 'root', m: '强壮' }, { t: 'able', y: 'suffix', m: '能够' }],
        logic: '让人变得强壮的 → 身体舒坦的 → 舒适的'
      }],
      ['dangerous', '危险的', 'adj.', '/ˈdeɪn.dʒɚ.əs/', '/ˈdeɪn.dʒər.əs/', 'It is dangerous to swim in this river.', '在这条河里游泳很危险。', 'mid', '六上 U3'],
      ['environment', '环境', 'n.', '/ɪnˈvaɪ.rən.mənt/', '/ɪnˈvaɪə.rən.mənt/', 'We should protect the environment.', '我们应该保护环境。', 'low', '六上 U4', {
        parts: [{ t: 'environ', y: 'root', m: '环绕' }, { t: 'ment', y: 'suffix', m: '名词后缀' }],
        logic: '环绕在我们周围的东西 → 环境'
      }],
      ['experiment', '实验', 'n.', '/ɪkˈsper.ə.mənt/', '/ɪkˈsper.ɪ.mənt/', 'We did an experiment in class.', '我们在课堂上做了一个实验。', 'low', '六上 U5', {
        parts: [{ t: 'ex', y: 'prefix', m: '向外' }, { t: 'peri', y: 'root', m: '尝试' }, { t: 'ment', y: 'suffix', m: '名词后缀' }],
        logic: '把尝试做出来 → 实验'
      }],
      ['imagine', '想象', 'v.', '/ɪˈmædʒ.ɪn/', '/ɪˈmædʒ.ɪn/', 'Imagine you are a bird.', '想象你是一只鸟。', 'mid', '六上 U2'],
      ['knowledge', '知识', 'n.', '/ˈnɑː.lɪdʒ/', '/ˈnɒl.ɪdʒ/', 'Reading gives us knowledge.', '阅读给我们知识。', 'mid', '六上 U5'],
      ['medicine', '药', 'n.', '/ˈmed.ə.sɪn/', '/ˈmed.ɪ.sən/', 'Take the medicine after meals.', '饭后吃药。', 'mid', '六上 U3'],
      ['necessary', '必要的', 'adj.', '/ˈnes.ə.ser.i/', '/ˈnes.ə.sər.i/', 'It is necessary to wash your hands.', '洗手是必要的。', 'low', '六上 U4'],
      ['opportunity', '机会', 'n.', '/ˌɑː.pɚˈtuː.nə.t̬i/', '/ˌɒp.əˈtjuː.nə.ti/', 'This is a good opportunity to learn.', '这是一个学习的好机会。', 'low', '六上 U6'],
      ['pollution', '污染', 'n.', '/pəˈluː.ʃən/', '/pəˈluː.ʃən/', 'Air pollution is a serious problem.', '空气污染是一个严重的问题。', 'mid', '六上 U4'],
      ['responsible', '有责任的', 'adj.', '/rɪˈspɑːn.sə.bəl/', '/rɪˈspɒn.sə.bəl/', 'He is responsible for the class library.', '他负责班级图书角。', 'low', '六上 U5']
    ]
  },
  {
    level: 6,
    title: '小升初衔接词',
    book: '六年级下册',
    desc: '抽象概念、学术表达',
    words: [
      ['achievement', '成就', 'n.', '/əˈtʃiːv.mənt/', '/əˈtʃiːv.mənt/', 'Winning the match was a great achievement.', '赢得比赛是一项伟大的成就。', 'low', '六下 U1', {
        parts: [{ t: 'achieve', y: 'root', m: '达成' }, { t: 'ment', y: 'suffix', m: '名词后缀' }],
        logic: '达成的事情 → 成就'
      }],
      ['atmosphere', '大气；气氛', 'n.', '/ˈæt.mə.sfɪr/', '/ˈæt.mə.sfɪə/', "The earth's atmosphere protects us.", '地球的大气层保护着我们。', 'low', '六下 U4'],
      ['communicate', '交流', 'v.', '/kəˈmjuː.nə.keɪt/', '/kəˈmjuː.nɪ.keɪt/', 'We communicate with friends online.', '我们在网上和朋友交流。', 'low', '六下 U2', {
        parts: [{ t: 'com', y: 'prefix', m: '共同' }, { t: 'mun', y: 'root', m: '公共' }, { t: 'icate', y: 'suffix', m: '动词后缀' }],
        logic: '把信息变成公共的 → 交流'
      }],
      ['consequence', '结果；后果', 'n.', '/ˈkɑːn.sə.kwens/', '/ˈkɒn.sɪ.kwəns/', 'Every choice has a consequence.', '每个选择都有结果。', 'low', '六下 U3'],
      ['enthusiasm', '热情', 'n.', '/ɪnˈθuː.zi.æz.əm/', '/ɪnˈθjuː.zi.æz.əm/', 'She talked about the project with enthusiasm.', '她满怀热情地谈论这个项目。', 'low', '六下 U5'],
      ['generation', '一代人', 'n.', '/ˌdʒen.əˈreɪ.ʃən/', '/ˌdʒen.əˈreɪ.ʃən/', 'Our generation grows up with the internet.', '我们这一代伴随着互联网长大。', 'low', '六下 U6'],
      ['independent', '独立的', 'adj.', '/ˌɪn.dɪˈpen.dənt/', '/ˌɪn.dɪˈpen.dənt/', 'She is an independent thinker.', '她是一个独立思考的人。', 'low', '六下 U2', {
        parts: [{ t: 'in', y: 'prefix', m: '不' }, { t: 'depend', y: 'root', m: '依靠' }, { t: 'ent', y: 'suffix', m: '形容词后缀' }],
        logic: '不依靠别人的 → 独立的'
      }],
      ['magnificent', '壮丽的', 'adj.', '/mæɡˈnɪf.ə.sənt/', '/mæɡˈnɪf.ɪ.sənt/', 'The view from the top is magnificent.', '山顶的景色非常壮丽。', 'low', '六下 U4'],
      ['perspective', '视角', 'n.', '/pɚˈspek.tɪv/', '/pəˈspek.tɪv/', 'Try to see it from another perspective.', '试着从另一个角度看它。', 'low', '六下 U5'],
      ['remarkable', '非凡的', 'adj.', '/rɪˈmɑːr.kə.bəl/', '/rɪˈmɑː.kə.bəl/', 'He made remarkable progress this term.', '这学期他取得了显著的进步。', 'low', '六下 U1'],
      ['sustainable', '可持续的', 'adj.', '/səˈsteɪ.nə.bəl/', '/səˈsteɪ.nə.bəl/', 'We need sustainable ways to live.', '我们需要可持续的生活方式。', 'low', '六下 U6'],
      ['vocabulary', '词汇', 'n.', '/vəˈkæb.jə.ler.i/', '/vəˈkæb.jə.lər.i/', 'Reading builds your vocabulary.', '阅读能扩充你的词汇量。', 'low', '六下 U3', {
        parts: [{ t: 'voc', y: 'root', m: '声音、叫' }, { t: 'abul', y: 'root', m: '词' }, { t: 'ary', y: 'suffix', m: '集合' }],
        logic: '词声音的集合 → 词汇'
      }]
    ]
  }
];

const POS_LABEL = {
  'n.': '名词',
  'v.': '动词',
  'adj.': '形容词',
  'adv.': '副词',
  'pron.': '代词',
  'num.': '数词'
};

/** 待审核的新词（教师端录入，P11 审核后才会进入学生学习范围） */
const PENDING_WORDS = [
  ['strawberry', '草莓', 'n.', '/ˈstrɔː.ber.i/', '/ˈstrɔː.bər.i/', 'She picked a red strawberry.', '她摘了一颗红草莓。', 'mid', '四上 U2', 0],
  ['bicycle', '自行车', 'n.', '/ˈbaɪ.sɪ.kəl/', '/ˈbaɪ.sɪ.kəl/', 'I ride a bicycle to school.', '我骑自行车上学。', 'mid', '四上 U5', 0],
  ['treasure', '宝藏', 'n.', '/ˈtreʒ.ɚ/', '/ˈtreʒ.ə/', 'They found a treasure map.', '他们找到了一张藏宝图。', 'low', '五上 U3', 0],
  ['chocolate', '巧克力', 'n.', '/ˈtʃɑːk.lət/', '/ˈtʃɒk.lət/', 'This chocolate tastes sweet.', '这块巧克力尝起来很甜。', 'mid', '五上 U2', 1],
  ['festival', '节日', 'n.', '/ˈfes.tə.vəl/', '/ˈfes.tɪ.vəl/', 'The Spring Festival is coming.', '春节要到了。', 'high', '五上 U1', 0],
  ['dictionary', '字典', 'n.', '/ˈdɪk.ʃə.ner.i/', '/ˈdɪk.ʃən.ər.i/', 'Look it up in your dictionary.', '在你的字典里查一下。', 'low', '五上 U4', 2]
];

function flatten() {
  const list = [];
  let seq = 0;
  BOOKS.forEach((book) => {
    book.words.forEach((row) => {
      seq += 1;
      list.push(buildWord(row, book, seq, 1));
    });
  });
  PENDING_WORDS.forEach((row) => {
    seq += 1;
    list.push(buildWord(row, null, seq, row[9]));
  });
  return list;
}

function buildWord(row, book, seq, status) {
  const id = 'W' + String(seq).padStart(3, '0');
  const roots = row[9] && row[9].parts ? row[9] : null;
  return {
    id,
    word: row[0],
    cn: row[1],
    pos: row[2],
    posLabel: POS_LABEL[row[2]] || row[2],
    us: row[3],
    uk: row[4],
    en: row[5],
    cnS: row[6],
    freq: row[7],
    unit: row[8],
    level: book ? book.level : 4,
    status, // 0 待审 / 1 已发布 / 2 驳回 / 3 停用
    roots: roots || null,
    audio: '',
    createdAt: book ? '2026-09-01 09:00:00' : '2026-10-30 16:20:00',
    submitter: book ? '教研组' : '王老师'
  };
}

const WORDS = flatten();

const LEVELS = BOOKS.map((b) => ({
  level: b.level,
  title: b.title,
  book: b.book,
  desc: b.desc,
  count: b.words.length
}));

const FREQ_LABEL = { high: '高频', mid: '中频', low: '低频' };

module.exports = { WORDS, LEVELS, BOOKS, FREQ_LABEL, POS_LABEL };
