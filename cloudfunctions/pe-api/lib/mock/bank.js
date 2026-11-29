/**
 * mock/bank.js —— 内置题库（教师端「内置题库」标签页的数据源）
 *
 * 定位：教师不必从零录词，打开词库页就能按主题浏览、勾选，一键加入班级词库。
 * 分组：一级按主题（8 个主题，对应小学常见话题），二级按级别（1~6 级）。
 *
 * 元组字段顺序：
 *   0 word  1 cn  2 pos  3 us  4 uk  5 en  6 cnS  7 freq  8 unit  9 level  10 theme
 *
 * 与 mock/words.js 的关系：内置题库是「可选素材」，与已发布词库可能重名；
 * 导入时按单词小写去重，重复词记为「已存在」并跳过，不会覆盖教师已维护的词条。
 */

const THEMES = [
  { key: 'family', label: '人与家庭', icon: 'user', desc: '家人称呼、人物关系' },
  { key: 'school', label: '校园生活', icon: 'book', desc: '教室、文具、校园活动' },
  { key: 'food', label: '食物与饮料', icon: 'cake', desc: '三餐、水果、饮品' },
  { key: 'animal', label: '动物与自然', icon: 'leaf', desc: '动物、植物、自然景物' },
  { key: 'weather', label: '天气与季节', icon: 'sun', desc: '天气状况、四季' },
  { key: 'action', label: '动作与日常', icon: 'bolt', desc: '常用动词、日常动作' },
  { key: 'study', label: '学习与学科', icon: 'book', desc: '学科名称、学习用品' },
  { key: 'advanced', label: '小升初衔接', icon: 'chart', desc: '高频抽象动词与形容词' }
];

const ROWS = [
  // —— 人与家庭 ——
  ['father', '父亲', 'n.', '/ˈfɑː.ðɚ/', '/ˈfɑː.ðə/', 'My father works in a hospital.', '我爸爸在医院工作。', 'high', '三上 U1', 1, 'family'],
  ['mother', '母亲', 'n.', '/ˈmʌð.ɚ/', '/ˈmʌð.ə/', 'My mother makes breakfast for us.', '妈妈给我们做早饭。', 'high', '三上 U1', 1, 'family'],
  ['sister', '姐妹', 'n.', '/ˈsɪs.tɚ/', '/ˈsɪs.tə/', 'My sister is two years older than me.', '我姐姐比我大两岁。', 'high', '三上 U1', 1, 'family'],
  ['brother', '兄弟', 'n.', '/ˈbrʌð.ɚ/', '/ˈbrʌð.ə/', 'His brother likes football.', '他哥哥喜欢足球。', 'high', '三上 U1', 1, 'family'],
  ['grandpa', '爷爷；外公', 'n.', '/ˈɡræm.pɑː/', '/ˈɡræm.pɑː/', 'Grandpa tells us stories at night.', '爷爷晚上给我们讲故事。', 'mid', '三上 U1', 1, 'family'],
  ['grandma', '奶奶；外婆', 'n.', '/ˈɡræm.mɑː/', '/ˈɡræm.mɑː/', 'Grandma grows flowers in the yard.', '奶奶在院子里种花。', 'mid', '三上 U1', 1, 'family'],
  ['family', '家庭', 'n.', '/ˈfæm.əl.i/', '/ˈfæm.əl.i/', 'We are a happy family.', '我们是一个幸福的家庭。', 'high', '三上 U1', 1, 'family'],
  ['friend', '朋友', 'n.', '/frend/', '/frend/', 'She is my best friend at school.', '她是我在学校最好的朋友。', 'high', '三上 U2', 1, 'family'],

  // —— 校园生活 ——
  ['classroom', '教室', 'n.', '/ˈklæs.ruːm/', '/ˈklɑːs.ruːm/', 'Our classroom is bright and clean.', '我们的教室明亮又干净。', 'high', '三上 U2', 1, 'school'],
  ['desk', '书桌', 'n.', '/desk/', '/desk/', 'Put your book on the desk.', '把书放在书桌上。', 'high', '三上 U2', 1, 'school'],
  ['chair', '椅子', 'n.', '/tʃer/', '/tʃeə/', 'This chair is too small for me.', '这把椅子对我来说太小了。', 'high', '三上 U2', 1, 'school'],
  ['blackboard', '黑板', 'n.', '/ˈblæk.bɔːrd/', '/ˈblæk.bɔːd/', 'The teacher writes on the blackboard.', '老师在黑板上写字。', 'mid', '三上 U2', 1, 'school'],
  ['ruler', '尺子', 'n.', '/ˈruː.lɚ/', '/ˈruː.lə/', 'May I use your ruler?', '我可以用你的尺子吗？', 'mid', '三上 U2', 1, 'school'],
  ['eraser', '橡皮', 'n.', '/ɪˈreɪ.sɚ/', '/ɪˈreɪ.zə/', 'I need an eraser for my drawing.', '我画画需要一块橡皮。', 'mid', '三上 U2', 1, 'school'],
  ['playground', '操场', 'n.', '/ˈpleɪ.ɡraʊnd/', '/ˈpleɪ.ɡraʊnd/', 'We play games on the playground.', '我们在操场上做游戏。', 'high', '三上 U3', 2, 'school'],
  ['homework', '家庭作业', 'n.', '/ˈhoʊm.wɝːk/', '/ˈhəʊm.wɜːk/', 'I finish my homework before dinner.', '我在晚饭前完成作业。', 'high', '三上 U3', 2, 'school'],

  // —— 食物与饮料 ——
  ['juice', '果汁', 'n.', '/dʒuːs/', '/dʒuːs/', 'I would like some orange juice.', '我想要一些橙汁。', 'high', '三上 U3', 1, 'food'],
  ['noodle', '面条', 'n.', '/ˈnuː.dəl/', '/ˈnuː.dəl/', 'We eat noodles on my birthday.', '我生日那天我们吃面条。', 'high', '三上 U3', 1, 'food'],
  ['rice', '米饭', 'n.', '/raɪs/', '/raɪs/', 'Would you like some rice?', '你想要一些米饭吗？', 'high', '三上 U3', 1, 'food'],
  ['soup', '汤', 'n.', '/suːp/', '/suːp/', 'The soup is hot and tasty.', '这汤又热又好喝。', 'mid', '三上 U3', 1, 'food'],
  ['vegetable', '蔬菜', 'n.', '/ˈvedʒ.tə.bəl/', '/ˈvedʒ.tə.bəl/', 'Eat more vegetables every day.', '每天多吃蔬菜。', 'mid', '四上 U1', 2, 'food'],
  ['hamburger', '汉堡包', 'n.', '/ˈhæm.bɝː.ɡɚ/', '/ˈhæm.bɜː.ɡə/', 'He ordered a hamburger and a coke.', '他点了一个汉堡和一杯可乐。', 'mid', '四上 U1', 2, 'food'],
  ['bread', '面包', 'n.', '/bred/', '/bred/', 'She buys bread on her way home.', '她回家路上买面包。', 'high', '三上 U4', 1, 'food'],
  ['ice cream', '冰淇淋', 'n.', '/ˌaɪs ˈkriːm/', '/ˌaɪs ˈkriːm/', 'We had ice cream after lunch.', '午饭后我们吃了冰淇淋。', 'mid', '三上 U4', 1, 'food'],

  // —— 动物与自然 ——
  ['bird', '鸟', 'n.', '/bɝːd/', '/bɜːd/', 'A bird is singing in the tree.', '一只鸟在树上唱歌。', 'high', '三上 U4', 1, 'animal'],
  ['duck', '鸭子', 'n.', '/dʌk/', '/dʌk/', 'The duck is swimming in the lake.', '鸭子在湖里游泳。', 'high', '三上 U4', 1, 'animal'],
  ['horse', '马', 'n.', '/hɔːrs/', '/hɔːs/', 'The horse runs across the field.', '马跑过田野。', 'mid', '三上 U4', 1, 'animal'],
  ['monkey', '猴子', 'n.', '/ˈmʌŋ.ki/', '/ˈmʌŋ.ki/', 'The monkey is eating a banana.', '猴子正在吃香蕉。', 'mid', '三上 U4', 1, 'animal'],
  ['panda', '熊猫', 'n.', '/ˈpæn.də/', '/ˈpæn.də/', 'Pandas live in the mountains of Sichuan.', '熊猫生活在四川的山区。', 'high', '三上 U4', 1, 'animal'],
  ['tiger', '老虎', 'n.', '/ˈtaɪ.ɡɚ/', '/ˈtaɪ.ɡə/', 'The tiger sleeps in the daytime.', '老虎白天睡觉。', 'mid', '三上 U4', 2, 'animal'],
  ['forest', '森林', 'n.', '/ˈfɔːr.ɪst/', '/ˈfɒr.ɪst/', 'Many animals live in the forest.', '许多动物生活在森林里。', 'mid', '四上 U2', 2, 'animal'],
  ['flower', '花', 'n.', '/ˈflaʊ.ɚ/', '/ˈflaʊ.ə/', 'The flowers open in spring.', '花在春天开放。', 'high', '三上 U4', 1, 'animal'],

  // —— 天气与季节 ——
  ['sunny', '晴朗的', 'adj.', '/ˈsʌn.i/', '/ˈsʌn.i/', 'It is sunny today, let us go out.', '今天晴朗，我们出去吧。', 'high', '三上 U5', 2, 'weather'],
  ['rainy', '下雨的', 'adj.', '/ˈreɪ.ni/', '/ˈreɪ.ni/', 'Take an umbrella on rainy days.', '下雨天带把伞。', 'high', '三上 U5', 2, 'weather'],
  ['cloudy', '多云的', 'adj.', '/ˈklaʊ.di/', '/ˈklaʊ.di/', 'It is cloudy but not cold.', '多云但不冷。', 'mid', '三上 U5', 2, 'weather'],
  ['windy', '有风的', 'adj.', '/ˈwɪn.di/', '/ˈwɪn.di/', 'It is windy, so we fly a kite.', '风很大，所以我们去放风筝。', 'mid', '三上 U5', 2, 'weather'],
  ['snow', '雪；下雪', 'n.', '/snoʊ/', '/snəʊ/', 'The snow covers the whole village.', '大雪覆盖了整个村庄。', 'mid', '三上 U5', 2, 'weather'],
  ['spring', '春天', 'n.', '/sprɪŋ/', '/sprɪŋ/', 'Birds come back in spring.', '鸟儿在春天回来。', 'high', '三上 U5', 1, 'weather'],
  ['summer', '夏天', 'n.', '/ˈsʌm.ɚ/', '/ˈsʌm.ə/', 'We swim a lot in summer.', '夏天我们经常游泳。', 'high', '三上 U5', 1, 'weather'],
  ['autumn', '秋天', 'n.', '/ˈɑː.t̬əm/', '/ˈɔː.təm/', 'Leaves turn yellow in autumn.', '秋天树叶变黄。', 'mid', '三上 U5', 1, 'weather'],

  // —— 动作与日常 ——
  ['run', '跑', 'v.', '/rʌn/', '/rʌn/', 'I run for ten minutes every morning.', '我每天早上跑十分钟。', 'high', '三上 U6', 1, 'action'],
  ['jump', '跳', 'v.', '/dʒʌmp/', '/dʒʌmp/', 'The children jump over the rope.', '孩子们跳绳。', 'high', '三上 U6', 1, 'action'],
  ['swim', '游泳', 'v.', '/swɪm/', '/swɪm/', 'Can you swim in the river?', '你能在河里游泳吗？', 'high', '三上 U6', 1, 'action'],
  ['dance', '跳舞', 'v.', '/dæns/', '/dɑːns/', 'She dances very well.', '她跳舞很好看。', 'mid', '三上 U6', 1, 'action'],
  ['sing', '唱歌', 'v.', '/sɪŋ/', '/sɪŋ/', 'Let us sing a song together.', '我们一起唱首歌吧。', 'high', '三上 U6', 1, 'action'],
  ['draw', '画画', 'v.', '/drɔː/', '/drɔː/', 'He likes to draw animals.', '他喜欢画动物。', 'mid', '三上 U6', 1, 'action'],
  ['wash', '洗', 'v.', '/wɑːʃ/', '/wɒʃ/', 'Wash your hands before meals.', '饭前洗手。', 'high', '三上 U6', 1, 'action'],
  ['clean', '打扫；干净的', 'v.', '/kliːn/', '/kliːn/', 'We clean the classroom on Friday.', '我们周五打扫教室。', 'high', '三上 U6', 2, 'action'],

  // —— 学习与学科 ——
  ['English', '英语', 'n.', '/ˈɪŋ.ɡlɪʃ/', '/ˈɪŋ.ɡlɪʃ/', 'I read English every evening.', '我每天晚上读英语。', 'high', '四上 U1', 2, 'study'],
  ['Chinese', '语文；中文', 'n.', '/ˌtʃaɪˈniːz/', '/ˌtʃaɪˈniːz/', 'Chinese is my favourite subject.', '语文是我最喜欢的科目。', 'high', '四上 U1', 2, 'study'],
  ['math', '数学', 'n.', '/mæθ/', '/mæθ/', 'Math is not difficult if you practise.', '多练数学就不难。', 'high', '四上 U1', 2, 'study'],
  ['music', '音乐', 'n.', '/ˈmjuː.zɪk/', '/ˈmjuː.zɪk/', 'We have music on Wednesday.', '我们周三有音乐课。', 'mid', '四上 U1', 2, 'study'],
  ['art', '美术', 'n.', '/ɑːrt/', '/ɑːt/', 'She draws a picture in art class.', '她在美术课上画了一幅画。', 'mid', '四上 U1', 2, 'study'],
  ['science', '科学', 'n.', '/ˈsaɪ.əns/', '/ˈsaɪ.əns/', 'Science helps us understand the world.', '科学帮助我们理解世界。', 'mid', '四上 U1', 3, 'study'],
  ['lesson', '课；一节课', 'n.', '/ˈles.ən/', '/ˈles.ən/', 'The first lesson starts at eight.', '第一节课八点开始。', 'high', '四上 U1', 2, 'study'],
  ['question', '问题', 'n.', '/ˈkwes.tʃən/', '/ˈkwes.tʃən/', 'May I ask you a question?', '我可以问你一个问题吗？', 'high', '四上 U2', 3, 'study'],

  // —— 小升初衔接 ——
  ['ability', '能力', 'n.', '/əˈbɪl.ə.t̬i/', '/əˈbɪl.ə.ti/', 'She has the ability to solve problems alone.', '她有独立解决问题的能力。', 'low', '六上 U1', 5, 'advanced'],
  ['choose', '选择', 'v.', '/tʃuːz/', '/tʃuːz/', 'You can choose any book you like.', '你可以选择任何喜欢的书。', 'mid', '六上 U1', 4, 'advanced'],
  ['describe', '描述', 'v.', '/dɪˈskraɪb/', '/dɪˈskraɪb/', 'Please describe the picture in English.', '请用英语描述这幅图。', 'low', '六上 U1', 4, 'advanced'],
  ['discuss', '讨论', 'v.', '/dɪˈskʌs/', '/dɪˈskʌs/', 'We discuss the question in groups.', '我们分组讨论这个问题。', 'low', '六上 U2', 5, 'advanced'],
  ['explain', '解释', 'v.', '/ɪkˈspleɪn/', '/ɪkˈspleɪn/', 'Can you explain the rule to me?', '你能给我解释这条规则吗？', 'low', '六上 U2', 5, 'advanced'],
  ['improve', '改进；提高', 'v.', '/ɪmˈpruːv/', '/ɪmˈpruːv/', 'Reading helps improve your writing.', '阅读有助于提高写作。', 'low', '六上 U2', 5, 'advanced'],
  ['prepare', '准备', 'v.', '/prɪˈper/', '/prɪˈpeə/', 'We prepare for the exam together.', '我们一起备考。', 'mid', '六上 U3', 4, 'advanced'],
  ['protect', '保护', 'v.', '/prəˈtekt/', '/prəˈtekt/', 'We should protect the environment.', '我们应该保护环境。', 'mid', '六上 U3', 5, 'advanced']
];

const WORDS = ROWS.map((r, i) => ({
  id: 'B' + String(i + 1).padStart(3, '0'),
  word: r[0],
  cn: r[1],
  pos: r[2],
  posLabel: { 'n.': '名词', 'v.': '动词', 'adj.': '形容词', 'adv.': '副词' }[r[2]] || '名词',
  us: r[3],
  uk: r[4],
  en: r[5],
  cnS: r[6],
  freq: r[7],
  unit: r[8],
  level: r[9],
  theme: r[10],
  audio: ''
}));

/** 按主题分组（供教师端分组浏览） */
function groupByTheme(list) {
  const src = list || WORDS;
  return THEMES.map((t) => {
    const items = src.filter((w) => w.theme === t.key);
    return Object.assign({}, t, {
      count: items.length,
      words: items
    });
  }).filter((g) => g.count > 0);
}

const themeLabel = THEMES.reduce((acc, t) => {
  acc[t.key] = t.label;
  return acc;
}, {});

module.exports = { THEMES, WORDS, groupByTheme, themeLabel };
