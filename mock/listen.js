/**
 * mock/listen.js —— 内置听力题库（题型 type=3「听音」）
 *
 * 定位：与 mock/bank.js（单词题库）并列的第二份内置素材。单词题库解决「教什么词」，
 * 听力题库解决「怎么听」——每道题都把「录音文本 + 题干 + 正确答案 + 干扰项 + 解析 + 难度」
 * 写全，教师可直接在词库页预览，学生可直接进入听力专练作答。
 *
 * 字段（每条一行对象，全部必填，缺失会被 scripts/check-listen.js 拦下）：
 *   subtype     题型：word | meaning | sentence | dialog | number | minimal
 *   level       适用级别 1~6（与 WORD.Level 同一套分级）
 *   difficulty  难度 1 基础 / 2 进阶 / 3 挑战（对应 QUESTION.Difficulty 1~3）
 *   theme       主题，取自 mock/bank.js 的 THEMES（family / school / …）
 *   audio       朗读文本（纯英文，直接交给 TTS；不含说话人标记、不含音标）
 *   stem        题干（中文，说明听什么、选什么）
 *   answer      正确答案文本（必须与某个选项完全一致）
 *   distractors 三个干扰项（与 answer、彼此都不能重复）
 *   explain     解析（中文，说明依据 + 干扰项为什么错）
 *   word        关联单词（可选，用于展示与发音；sentence/dialog/number 可空）
 *   phonetic    音标（可选，单词类题型提供）
 *   script      展示用原文（可选，默认等于 audio；对话可带 A/B 标记）
 *   cn          原文中文翻译（可选，答完后展示）
 *
 * 选项顺序不写死在数据里：materialize() 按题目 ID 做确定性轮转，
 * 保证正确答案落在 A/B/C/D 的分布大致均匀，避免「答案总在 A」被猜中。
 */

const bank = require('./bank');

const SUBTYPES = [
  { key: 'word', label: '听音选词', desc: '听单词，选出正确拼写', kind: 'word', count: 4 },
  { key: 'meaning', label: '听音选义', desc: '听单词，选出中文意思', kind: 'word', count: 4 },
  { key: 'sentence', label: '听句选词', desc: '听句子，选出句中的目标词', kind: 'sentence', count: 4 },
  { key: 'dialog', label: '听对话选信息', desc: '听一问一答，选出关键信息', kind: 'sentence', count: 4 },
  { key: 'number', label: '听句选数字', desc: '听句子，选出数字、时间或价格', kind: 'sentence', count: 4 },
  { key: 'minimal', label: '辨音', desc: '听单词，区分容易混淆的最小对立词', kind: 'word', count: 4 }
];

const DIFFICULTY = { 1: '基础', 2: '进阶', 3: '挑战' };

const SUBTYPE_MAP = SUBTYPES.reduce((acc, s) => {
  acc[s.key] = s;
  return acc;
}, {});

/* ------------------------------ 题库数据 ------------------------------ */

const RAW = [
  /* ============================ 听音选词 ============================ */
  {
    subtype: 'word', level: 1, difficulty: 1, theme: 'family',
    audio: 'father', word: 'father', phonetic: '/ˈfɑːðə/',
    stem: '听录音，选出你听到的单词',
    answer: 'father', distractors: ['mother', 'brother', 'sister'],
    explain: '录音读的是 father /ˈfɑːðə/「父亲」；mother 母亲，brother 兄弟，sister 姐妹，四个词都是家人称呼，要听第一个音节。'
  },
  {
    subtype: 'word', level: 1, difficulty: 1, theme: 'school',
    audio: 'desk', word: 'desk', phonetic: '/desk/',
    stem: '听录音，选出你听到的单词',
    answer: 'desk', distractors: ['duck', 'dish', 'dog'],
    explain: '录音读的是 desk /desk/「书桌」，结尾是清辅音 /k/；duck 是「鸭子」，dish 是「盘子」，dog 是「狗」。'
  },
  {
    subtype: 'word', level: 1, difficulty: 1, theme: 'food',
    audio: 'rice', word: 'rice', phonetic: '/raɪs/',
    stem: '听录音，选出你听到的单词',
    answer: 'rice', distractors: ['juice', 'bread', 'soup'],
    explain: '录音读的是 rice /raɪs/「米饭」；juice 是「果汁」，bread 是「面包」，soup 是「汤」。rice 与 juice 都含 /s/ 音，容易混。'
  },
  {
    subtype: 'word', level: 1, difficulty: 2, theme: 'animal',
    audio: 'bird', word: 'bird', phonetic: '/bɜːd/',
    stem: '听录音，选出你听到的单词',
    answer: 'bird', distractors: ['bear', 'duck', 'horse'],
    explain: '录音读的是 bird /bɜːd/「鸟」，中间是长元音 /ɜː/；bear 是「熊」，duck 是「鸭子」，horse 是「马」。'
  },
  {
    subtype: 'word', level: 2, difficulty: 1, theme: 'weather',
    audio: 'sunny', word: 'sunny', phonetic: '/ˈsʌni/',
    stem: '听录音，选出你听到的单词',
    answer: 'sunny', distractors: ['Sunday', 'snowy', 'windy'],
    explain: '录音读的是 sunny /ˈsʌni/「晴朗的」，结尾是 /i/；Sunday /ˈsʌndeɪ/ 是「星期日」，结尾是 /deɪ/，两个词开头相同。'
  },
  {
    subtype: 'word', level: 2, difficulty: 1, theme: 'study',
    audio: 'English', word: 'English', phonetic: '/ˈɪŋɡlɪʃ/',
    stem: '听录音，选出你听到的单词',
    answer: 'English', distractors: ['Chinese', 'math', 'music'],
    explain: '录音读的是 English「英语」；Chinese 是「语文」，math 是「数学」，music 是「音乐」，四个都是科目名。'
  },
  {
    subtype: 'word', level: 2, difficulty: 2, theme: 'action',
    audio: 'swim', word: 'swim', phonetic: '/swɪm/',
    stem: '听录音，选出你听到的单词',
    answer: 'swim', distractors: ['sing', 'run', 'jump'],
    explain: '录音读的是 swim /swɪm/「游泳」，以 /m/ 结尾；sing /sɪŋ/ 是「唱歌」，以 /ŋ/ 结尾，两个词只差尾音。'
  },
  {
    subtype: 'word', level: 2, difficulty: 2, theme: 'animal',
    audio: 'monkey', word: 'monkey', phonetic: '/ˈmʌŋki/',
    stem: '听录音，选出你听到的单词',
    answer: 'monkey', distractors: ['money', 'mother', 'panda'],
    explain: '录音读的是 monkey /ˈmʌŋki/「猴子」；money /ˈmʌni/ 是「钱」，两个词只差中间 /ŋk/ 与 /n/。'
  },
  {
    subtype: 'word', level: 3, difficulty: 1, theme: 'school',
    audio: 'playground', word: 'playground', phonetic: '/ˈpleɪɡraʊnd/',
    stem: '听录音，选出你听到的单词',
    answer: 'playground', distractors: ['classroom', 'blackboard', 'homework'],
    explain: '录音读的是 playground「操场」，由 play + ground 合成；classroom 是「教室」，blackboard 是「黑板」。'
  },
  {
    subtype: 'word', level: 3, difficulty: 2, theme: 'food',
    audio: 'vegetable', word: 'vegetable', phonetic: '/ˈvedʒtəbl/',
    stem: '听录音，选出你听到的单词',
    answer: 'vegetable', distractors: ['hamburger', 'ice cream', 'bread'],
    explain: '录音读的是 vegetable /ˈvedʒtəbl/「蔬菜」，中间的音节很轻，听起来像三拍；hamburger 是「汉堡包」。'
  },
  {
    subtype: 'word', level: 3, difficulty: 2, theme: 'study',
    audio: 'question', word: 'question', phonetic: '/ˈkwestʃən/',
    stem: '听录音，选出你听到的单词',
    answer: 'question', distractors: ['quiet', 'lesson', 'science'],
    explain: '录音读的是 question /ˈkwestʃən/「问题」，重音在第一音节；quiet /ˈkwaɪət/ 是「安静的」，两个词都以 /kw/ 开头。'
  },
  {
    subtype: 'word', level: 4, difficulty: 3, theme: 'advanced',
    audio: 'describe', word: 'describe', phonetic: '/dɪˈskraɪb/',
    stem: '听录音，选出你听到的单词',
    answer: 'describe', distractors: ['decide', 'discover', 'depend'],
    explain: '录音读的是 describe /dɪˈskraɪb/「描述」，重音在第二音节；decide 是「决定」，discover 是「发现」。'
  },
  {
    subtype: 'word', level: 5, difficulty: 2, theme: 'advanced',
    audio: 'discuss', word: 'discuss', phonetic: '/dɪˈskʌs/',
    stem: '听录音，选出你听到的单词',
    answer: 'discuss', distractors: ['discover', 'describe', 'decide'],
    explain: '录音读的是 discuss /dɪˈskʌs/「讨论」，结尾是 /s/；describe 是「描述」，discover 是「发现」。'
  },
  {
    subtype: 'word', level: 6, difficulty: 3, theme: 'advanced',
    audio: 'ability', word: 'ability', phonetic: '/əˈbɪləti/',
    stem: '听录音，选出你听到的单词',
    answer: 'ability', distractors: ['activity', 'advice', 'arrive'],
    explain: '录音读的是 ability /əˈbɪləti/「能力」，由 able + -ity 构成；activity 是「活动」，两个词只差 /bɪ/ 与 /tɪ/。'
  },
  {
    subtype: 'word', level: 6, difficulty: 3, theme: 'advanced',
    audio: 'environment', word: 'environment', phonetic: '/ɪnˈvaɪrənmənt/',
    stem: '听录音，选出你听到的单词',
    answer: 'environment', distractors: ['equipment', 'experiment', 'entertainment'],
    explain: '录音读的是 environment /ɪnˈvaɪrənmənt/「环境」，重音在第二音节；experiment 是「实验」，equipment 是「设备」。'
  },

  /* ============================ 听音选义 ============================ */
  {
    subtype: 'meaning', level: 1, difficulty: 1, theme: 'family',
    audio: 'mother', word: 'mother', phonetic: '/ˈmʌðə/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '母亲', distractors: ['父亲', '兄弟', '姐妹'],
    explain: '录音读的是 mother「母亲」；father 父亲，brother 兄弟，sister 姐妹。'
  },
  {
    subtype: 'meaning', level: 1, difficulty: 1, theme: 'food',
    audio: 'noodle', word: 'noodle', phonetic: '/ˈnuːdl/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '面条', distractors: ['米饭', '汤', '面包'],
    explain: '录音读的是 noodle「面条」，常用复数 noodles；rice 米饭，soup 汤，bread 面包。'
  },
  {
    subtype: 'meaning', level: 1, difficulty: 2, theme: 'animal',
    audio: 'panda', word: 'panda', phonetic: '/ˈpændə/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '熊猫', distractors: ['老虎', '猴子', '鸭子'],
    explain: '录音读的是 panda「熊猫」；tiger 老虎，monkey 猴子，duck 鸭子。'
  },
  {
    subtype: 'meaning', level: 2, difficulty: 1, theme: 'weather',
    audio: 'autumn', word: 'autumn', phonetic: '/ˈɔːtəm/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '秋天', distractors: ['春天', '夏天', '冬天'],
    explain: '录音读的是 autumn「秋天」；spring 春天，summer 夏天，winter 冬天。'
  },
  {
    subtype: 'meaning', level: 2, difficulty: 1, theme: 'action',
    audio: 'wash', word: 'wash', phonetic: '/wɒʃ/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '洗', distractors: ['打扫', '画画', '唱歌'],
    explain: '录音读的是 wash「洗」，wash your hands 洗手；clean 打扫，draw 画画，sing 唱歌。'
  },
  {
    subtype: 'meaning', level: 2, difficulty: 2, theme: 'school',
    audio: 'homework', word: 'homework', phonetic: '/ˈhəʊmwɜːk/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '家庭作业', distractors: ['教室', '操场', '黑板'],
    explain: '录音读的是 homework「家庭作业」，由 home + work 合成；classroom 教室，playground 操场。'
  },
  {
    subtype: 'meaning', level: 3, difficulty: 2, theme: 'study',
    audio: 'science', word: 'science', phonetic: '/ˈsaɪəns/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '科学', distractors: ['数学', '美术', '音乐'],
    explain: '录音读的是 science「科学」，字母 c 在这里读 /s/；math 数学，art 美术，music 音乐。'
  },
  {
    subtype: 'meaning', level: 3, difficulty: 2, theme: 'food',
    audio: 'vegetable', word: 'vegetable', phonetic: '/ˈvedʒtəbl/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '蔬菜', distractors: ['水果', '汉堡包', '冰淇淋'],
    explain: '录音读的是 vegetable「蔬菜」，常写复数 vegetables；fruit 水果，hamburger 汉堡包。'
  },
  {
    subtype: 'meaning', level: 4, difficulty: 3, theme: 'advanced',
    audio: 'protect', word: 'protect', phonetic: '/prəˈtekt/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '保护', distractors: ['准备', '改进', '解释'],
    explain: '录音读的是 protect「保护」，protect the environment 保护环境；prepare 准备，improve 改进，explain 解释。'
  },
  {
    subtype: 'meaning', level: 4, difficulty: 2, theme: 'advanced',
    audio: 'choose', word: 'choose', phonetic: '/tʃuːz/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '选择', distractors: ['描述', '讨论', '准备'],
    explain: '录音读的是 choose「选择」，过去式是 chose；describe 描述，discuss 讨论，prepare 准备。'
  },
  {
    subtype: 'meaning', level: 5, difficulty: 2, theme: 'advanced',
    audio: 'improve', word: 'improve', phonetic: '/ɪmˈpruːv/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '改进；提高', distractors: ['保护', '解释', '讨论'],
    explain: '录音读的是 improve「改进；提高」，improve your writing 提高写作；protect 保护，explain 解释。'
  },
  {
    subtype: 'meaning', level: 5, difficulty: 2, theme: 'advanced',
    audio: 'explain', word: 'explain', phonetic: '/ɪkˈspleɪn/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '解释', distractors: ['期待', '表达', '探索'],
    explain: '录音读的是 explain「解释」，explain the rule 解释规则；expect 期待，express 表达，explore 探索。'
  },
  {
    subtype: 'meaning', level: 5, difficulty: 3, theme: 'advanced',
    audio: 'discuss', word: 'discuss', phonetic: '/dɪˈskʌs/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '讨论', distractors: ['发现', '描述', '决定'],
    explain: '录音读的是 discuss「讨论」，名词形式是 discussion；discover 发现，describe 描述，decide 决定。'
  },
  {
    subtype: 'meaning', level: 6, difficulty: 3, theme: 'advanced',
    audio: 'environment', word: 'environment', phonetic: '/ɪnˈvaɪrənmənt/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '环境', distractors: ['设备', '实验', '娱乐'],
    explain: '录音读的是 environment「环境」，protect the environment 保护环境；equipment 设备，experiment 实验。'
  },

  /* ============================ 听句选词 ============================ */
  {
    subtype: 'sentence', level: 1, difficulty: 1, theme: 'school',
    audio: 'Our classroom is bright and clean.',
    stem: '听句子，选出句子中提到的地点',
    answer: 'classroom', distractors: ['blackboard', 'playground', 'homework'],
    explain: '原文：Our classroom is bright and clean.（我们的教室明亮又干净。）听到的是 classroom「教室」。',
    cn: '我们的教室明亮又干净。'
  },
  {
    subtype: 'sentence', level: 1, difficulty: 1, theme: 'family',
    audio: 'My sister is two years older than me.',
    stem: '听句子，选出句子中提到的人',
    answer: 'sister', distractors: ['brother', 'mother', 'grandma'],
    explain: '原文：My sister is two years older than me.（我姐姐比我大两岁。）sister 是「姐妹」。',
    cn: '我姐姐比我大两岁。'
  },
  {
    subtype: 'sentence', level: 1, difficulty: 2, theme: 'food',
    audio: 'We eat noodles on my birthday.',
    stem: '听句子，选出句子中提到的食物',
    answer: 'noodles', distractors: ['rice', 'soup', 'bread'],
    explain: '原文：We eat noodles on my birthday.（我们在我生日那天吃面条。）noodles 是「面条」。',
    cn: '我们在我生日那天吃面条。'
  },
  {
    subtype: 'sentence', level: 1, difficulty: 2, theme: 'animal',
    audio: 'A bird is singing in the tree.',
    stem: '听句子，选出句子中提到的动物',
    answer: 'bird', distractors: ['duck', 'horse', 'tiger'],
    explain: '原文：A bird is singing in the tree.（一只鸟在树上唱歌。）bird 是「鸟」。',
    cn: '一只鸟在树上唱歌。'
  },
  {
    subtype: 'sentence', level: 2, difficulty: 1, theme: 'weather',
    audio: 'Take an umbrella on rainy days.',
    stem: '听句子，选出句子中提到的天气',
    answer: 'rainy', distractors: ['sunny', 'cloudy', 'windy'],
    explain: '原文：Take an umbrella on rainy days.（下雨天要带伞。）rainy 是「下雨的」，rain 是「雨」。',
    cn: '下雨天要带伞。'
  },
  {
    subtype: 'sentence', level: 2, difficulty: 1, theme: 'school',
    audio: 'We play games on the playground.',
    stem: '听句子，选出句子中提到的地点',
    answer: 'playground', distractors: ['classroom', 'desk', 'blackboard'],
    explain: '原文：We play games on the playground.（我们在操场上做游戏。）playground 是「操场」。',
    cn: '我们在操场上做游戏。'
  },
  {
    subtype: 'sentence', level: 2, difficulty: 2, theme: 'action',
    audio: 'Wash your hands before meals.',
    stem: '听句子，选出句子中提到的动作',
    answer: 'wash', distractors: ['clean', 'draw', 'sing'],
    explain: '原文：Wash your hands before meals.（饭前洗手。）wash 是「洗」，clean 是「打扫」。',
    cn: '饭前洗手。'
  },
  {
    subtype: 'sentence', level: 2, difficulty: 2, theme: 'study',
    audio: 'We have music on Wednesday.',
    stem: '听句子，选出句子中提到的科目',
    answer: 'music', distractors: ['math', 'art', 'science'],
    explain: '原文：We have music on Wednesday.（我们周三有音乐课。）music 是「音乐」。',
    cn: '我们周三有音乐课。'
  },
  {
    subtype: 'sentence', level: 3, difficulty: 2, theme: 'animal',
    audio: 'Many animals live in the forest.',
    stem: '听句子，选出句子中提到的地点',
    answer: 'forest', distractors: ['flower', 'playground', 'mountain'],
    explain: '原文：Many animals live in the forest.（许多动物住在森林里。）forest 是「森林」。',
    cn: '许多动物住在森林里。'
  },
  {
    subtype: 'sentence', level: 3, difficulty: 2, theme: 'food',
    audio: 'Eat more vegetables every day.',
    stem: '听句子，选出句子中提到的食物',
    answer: 'vegetables', distractors: ['hamburgers', 'bread', 'ice cream'],
    explain: '原文：Eat more vegetables every day.（每天多吃蔬菜。）vegetables 是「蔬菜」的复数。',
    cn: '每天多吃蔬菜。'
  },
  {
    subtype: 'sentence', level: 3, difficulty: 3, theme: 'study',
    audio: 'Science helps us understand the world.',
    stem: '听句子，选出句子中提到的科目',
    answer: 'science', distractors: ['music', 'math', 'Chinese'],
    explain: '原文：Science helps us understand the world.（科学帮助我们理解世界。）science 是「科学」。',
    cn: '科学帮助我们理解世界。'
  },
  {
    subtype: 'sentence', level: 4, difficulty: 2, theme: 'advanced',
    audio: 'Please describe the picture in English.',
    stem: '听句子，选出句子中提到的动作',
    answer: 'describe', distractors: ['discuss', 'explain', 'prepare'],
    explain: '原文：Please describe the picture in English.（请用英语描述这幅图。）describe 是「描述」。',
    cn: '请用英语描述这幅图。'
  },
  {
    subtype: 'sentence', level: 4, difficulty: 3, theme: 'advanced',
    audio: 'We should protect the environment.',
    stem: '听句子，选出句子中提到的动作',
    answer: 'protect', distractors: ['improve', 'prepare', 'discuss'],
    explain: '原文：We should protect the environment.（我们应该保护环境。）protect 是「保护」。',
    cn: '我们应该保护环境。'
  },
  {
    subtype: 'sentence', level: 5, difficulty: 2, theme: 'advanced',
    audio: 'We prepare for the exam together.',
    stem: '听句子，选出句子中提到的动作',
    answer: 'prepare', distractors: ['protect', 'improve', 'explain'],
    explain: '原文：We prepare for the exam together.（我们一起备考。）prepare for 是「为……做准备」。',
    cn: '我们一起备考。'
  },
  {
    subtype: 'sentence', level: 5, difficulty: 2, theme: 'advanced',
    audio: 'Reading helps improve your writing.',
    stem: '听句子，选出句子中提到的动作',
    answer: 'improve', distractors: ['invent', 'invite', 'imagine'],
    explain: '原文：Reading helps improve your writing.（阅读有助于提高写作。）improve 是「改进；提高」。',
    cn: '阅读有助于提高写作。'
  },
  {
    subtype: 'sentence', level: 6, difficulty: 3, theme: 'advanced',
    audio: 'Everyone should take care of the environment.',
    stem: '听句子，选出句子中提到的名词',
    answer: 'environment', distractors: ['equipment', 'experiment', 'entertainment'],
    explain: '原文：Everyone should take care of the environment.（每个人都应该爱护环境。）environment 是「环境」。',
    cn: '每个人都应该爱护环境。'
  },
  {
    subtype: 'sentence', level: 6, difficulty: 3, theme: 'advanced',
    audio: 'She has the ability to solve problems alone.',
    stem: '听句子，选出句子中提到的名词',
    answer: 'ability', distractors: ['activity', 'advice', 'arrival'],
    explain: '原文：She has the ability to solve problems alone.（她有独立解决问题的能力。）ability 是「能力」。',
    cn: '她有独立解决问题的能力。'
  },

  /* ============================ 听对话选信息 ============================ */
  {
    subtype: 'dialog', level: 1, difficulty: 1, theme: 'food',
    audio: 'What would you like? I would like some orange juice. Here you are.',
    script: 'A: What would you like?\nB: I would like some orange juice.\nA: Here you are.',
    stem: '听对话，选出孩子想要的东西',
    answer: '橙汁', distractors: ['米饭', '面条', '汤'],
    explain: '想要的东西是 orange juice「橙汁」；rice 米饭，noodles 面条，soup 汤。',
    cn: 'A：你想要什么？B：我想要一些橙汁。A：给你。'
  },
  {
    subtype: 'dialog', level: 1, difficulty: 2, theme: 'animal',
    audio: 'Do you like pandas? Yes, I do. They are from Sichuan.',
    script: 'A: Do you like pandas?\nB: Yes, I do. They are from Sichuan.',
    stem: '听对话，选出熊猫来自哪里',
    answer: '四川', distractors: ['北京', '上海', '广东'],
    explain: 'They are from Sichuan 说明熊猫来自四川；from 后面接地点。',
    cn: 'A：你喜欢熊猫吗？B：喜欢，它们来自四川。'
  },
  {
    subtype: 'dialog', level: 2, difficulty: 1, theme: 'school',
    audio: 'How many books are there on the desk? There are twelve books.',
    script: 'A: How many books are there on the desk?\nB: There are twelve books.',
    stem: '听对话，选出书的本数',
    answer: '12 本', distractors: ['2 本', '20 本', '10 本'],
    explain: 'twelve 是 12；twenty 是 20，注意 -twelve 与 -twenty 的区别。',
    cn: 'A：桌上有多少本书？B：有十二本。'
  },
  {
    subtype: 'dialog', level: 2, difficulty: 1, theme: 'action',
    audio: 'Can you swim? No, I cannot. But I can sing. Let\'s sing together.',
    script: 'A: Can you swim?\nB: No, I cannot. But I can sing.\nA: Let\'s sing together.',
    stem: '听对话，选出孩子会做的事',
    answer: '唱歌', distractors: ['游泳', '跳舞', '画画'],
    explain: '答语先说 No, I cannot 表示不会游泳，But I can sing 才是会做的事。',
    cn: 'A：你会游泳吗？B：不会，但我会唱歌。A：我们一起唱吧。'
  },
  {
    subtype: 'dialog', level: 2, difficulty: 2, theme: 'weather',
    audio: 'What is the weather like today? It is cloudy and cool.',
    script: 'A: What is the weather like today?\nB: It is cloudy and cool.',
    stem: '听对话，选出今天的天气',
    answer: '多云', distractors: ['晴朗', '下雨', '下雪'],
    explain: 'cloudy 是「多云的」；sunny 晴朗，rainy 下雨，snowy 下雪。cool 是「凉爽的」。',
    cn: 'A：今天天气怎么样？B：多云，很凉爽。'
  },
  {
    subtype: 'dialog', level: 3, difficulty: 1, theme: 'family',
    audio: 'Who is the man in the photo? He is my uncle. He looks young.',
    script: 'A: Who is the man in the photo?\nB: He is my uncle.\nA: He looks young.',
    stem: '听对话，选出照片里的男人是谁',
    answer: '叔叔', distractors: ['爸爸', '爷爷', '哥哥'],
    explain: 'uncle 是「叔叔；舅舅」；father 爸爸，grandpa 爷爷，brother 哥哥。',
    cn: 'A：照片里的男人是谁？B：他是我叔叔。A：他看起来很年轻。'
  },
  {
    subtype: 'dialog', level: 3, difficulty: 2, theme: 'study',
    audio: 'What is your favourite subject? I like English best.',
    script: 'A: What is your favourite subject?\nB: I like English best.',
    stem: '听对话，选出孩子最喜欢的科目',
    answer: '英语', distractors: ['语文', '数学', '科学'],
    explain: 'favourite subject 是「最喜欢的科目」，答语 I like English best 说明是英语。',
    cn: 'A：你最喜欢哪个科目？B：我最喜欢英语。'
  },
  {
    subtype: 'dialog', level: 3, difficulty: 2, theme: 'school',
    audio: 'Where do we have lunch? In the school dining hall.',
    script: 'A: Where do we have lunch?\nB: In the school dining hall.',
    stem: '听对话，选出吃午饭的地点',
    answer: '学校食堂', distractors: ['教室', '操场', '家里'],
    explain: 'dining hall 是「食堂」，school dining hall 就是「学校食堂」。',
    cn: 'A：我们在哪里吃午饭？B：在学校食堂。'
  },
  {
    subtype: 'dialog', level: 4, difficulty: 2, theme: 'advanced',
    audio: 'Why are you so happy? Because I passed the English test.',
    script: 'A: Why are you so happy?\nB: Because I passed the English test.',
    stem: '听对话，选出孩子高兴的原因',
    answer: '通过了英语测试', distractors: ['明天放假', '收到礼物', '买到新书'],
    explain: 'pass the test 是「通过测试」，Because 后面就是原因。',
    cn: 'A：你为什么这么高兴？B：因为我通过了英语测试。'
  },
  {
    subtype: 'dialog', level: 4, difficulty: 3, theme: 'action',
    audio: 'When will we go to the park? On Saturday morning. OK, see you at the gate.',
    script: 'A: When will we go to the park?\nB: On Saturday morning.\nA: OK, see you at the gate.',
    stem: '听对话，选出约定的时间',
    answer: '周六上午', distractors: ['周日上午', '周五下午', '周一下午'],
    explain: 'Saturday 是「周六」，morning 是「上午」；Friday 周五，Monday 周一。',
    cn: 'A：我们什么时候去公园？B：周六上午。A：好的，大门口见。'
  },
  {
    subtype: 'dialog', level: 5, difficulty: 2, theme: 'action',
    audio: 'How do you go to school? I usually go by bus.',
    script: 'A: How do you go to school?\nB: I usually go by bus.',
    stem: '听对话，选出孩子上学的方式',
    answer: '坐公交车', distractors: ['步行', '骑车', '坐地铁'],
    explain: 'by bus 是「坐公交车」；on foot 步行，by bike 骑车，by subway 坐地铁。',
    cn: 'A：你怎么去上学？B：我通常坐公交车。'
  },
  {
    subtype: 'dialog', level: 5, difficulty: 3, theme: 'weather',
    audio: 'Which season do you like best? I like winter because I can make a snowman.',
    script: 'A: Which season do you like best?\nB: I like winter because I can make a snowman.',
    stem: '听对话，选出孩子最喜欢的季节',
    answer: '冬天', distractors: ['春天', '夏天', '秋天'],
    explain: 'winter 是「冬天」，make a snowman 是「堆雪人」；spring 春，summer 夏，autumn 秋。',
    cn: 'A：你最喜欢哪个季节？B：我喜欢冬天，因为可以堆雪人。'
  },
  {
    subtype: 'dialog', level: 5, difficulty: 3, theme: 'advanced',
    audio: 'How long does it take to get to school? About twenty minutes on foot. Then let\'s leave earlier.',
    script: 'A: How long does it take to get to school?\nB: About twenty minutes on foot.\nA: Then let\'s leave earlier.',
    stem: '听对话，选出到学校要多久',
    answer: '步行约 20 分钟', distractors: ['步行约 12 分钟', '坐车约 20 分钟', '骑车约 10 分钟'],
    explain: 'How long 问「多久」，twenty minutes 是 20 分钟，on foot 是「步行」。',
    cn: 'A：到学校要多久？B：步行大约二十分钟。A：那我们早点出发吧。'
  },
  {
    subtype: 'dialog', level: 6, difficulty: 2, theme: 'family',
    audio: 'What does your father do? He is a doctor.',
    script: 'A: What does your father do?\nB: He is a doctor.',
    stem: '听对话，选出爸爸的职业',
    answer: '医生', distractors: ['老师', '司机', '护士'],
    explain: 'What does your father do? 是问职业，答语 a doctor 是「医生」。',
    cn: 'A：你爸爸做什么工作？B：他是一名医生。'
  },
  {
    subtype: 'dialog', level: 6, difficulty: 3, theme: 'school',
    audio: 'What are you going to do this weekend? I am going to visit the science museum. That sounds interesting.',
    script: 'A: What are you going to do this weekend?\nB: I am going to visit the science museum.\nA: That sounds interesting.',
    stem: '听对话，选出周末的安排',
    answer: '参观科学博物馆', distractors: ['去图书馆借书', '在家写作业', '去公园踢球'],
    explain: 'be going to 表示计划，visit the science museum 是「参观科学博物馆」。',
    cn: 'A：这个周末你打算做什么？B：我打算去参观科学博物馆。A：听起来很有趣。'
  },

  /* ============================ 听句选数字 ============================ */
  {
    subtype: 'number', level: 1, difficulty: 1, theme: 'school',
    audio: 'I have three pencils.',
    stem: '听句子，选出你听到的数字',
    answer: '3', distractors: ['13', '30', '33'],
    explain: 'three 是 3；thirteen 13，thirty 30，注意 -teen 与 -ty 的区别。',
    cn: '我有三支铅笔。'
  },
  {
    subtype: 'number', level: 1, difficulty: 2, theme: 'school',
    audio: 'There are fifteen boys in my class.',
    stem: '听句子，选出你听到的数字',
    answer: '15', distractors: ['50', '5', '55'],
    explain: 'fifteen 是 15，重音在第二个音节；fifty 是 50，重音在第一个音节。',
    cn: '我们班有十五个男生。'
  },
  {
    subtype: 'number', level: 2, difficulty: 1, theme: 'family',
    audio: 'My grandpa is seventy years old.',
    stem: '听句子，选出你听到的数字',
    answer: '70', distractors: ['17', '7', '77'],
    explain: 'seventy 是 70；seventeen 是 17，要分清 -ty 与 -teen。',
    cn: '我爷爷七十岁了。'
  },
  {
    subtype: 'number', level: 2, difficulty: 2, theme: 'food',
    audio: 'The book costs twelve yuan.',
    stem: '听句子，选出你听到的价格',
    answer: '12 元', distractors: ['20 元', '2 元', '22 元'],
    explain: 'twelve 是 12，twenty 是 20，两个词开头都是 /tw/，要听清词尾。',
    cn: '这本书十二元。'
  },
  {
    subtype: 'number', level: 2, difficulty: 2, theme: 'action',
    audio: 'I get up at six thirty.',
    stem: '听句子，选出你听到的时间',
    answer: '6:30', distractors: ['6:13', '3:06', '7:30'],
    explain: '英文时间先说小时再说分钟：six thirty 是 6:30；six thirteen 才是 6:13。',
    cn: '我六点半起床。'
  },
  {
    subtype: 'number', level: 3, difficulty: 2, theme: 'school',
    audio: 'There are forty students in the playground.',
    stem: '听句子，选出你听到的数字',
    answer: '40', distractors: ['14', '4', '44'],
    explain: 'forty 是 40（注意拼写不是 fourty）；fourteen 是 14。',
    cn: '操场上有四十个学生。'
  },
  {
    subtype: 'number', level: 3, difficulty: 3, theme: 'action',
    audio: 'The train leaves at eight fifteen.',
    stem: '听句子，选出你听到的时间',
    answer: '8:15', distractors: ['8:50', '8:05', '8:45'],
    explain: 'eight fifteen 是 8:15；eight fifty 是 8:50，注意 -teen 与 -ty。',
    cn: '火车八点十五分发车。'
  },
  {
    subtype: 'number', level: 4, difficulty: 2, theme: 'family',
    audio: 'My birthday is on the twenty-first of May.',
    stem: '听句子，选出你听到的日期',
    answer: '5 月 21 日', distractors: ['5 月 12 日', '5 月 20 日', '5 月 2 日'],
    explain: '序数词 twenty-first 是「第二十一」，所以是 5 月 21 日；twenty 是 20。',
    cn: '我的生日是五月二十一日。'
  },
  {
    subtype: 'number', level: 4, difficulty: 3, theme: 'food',
    audio: 'The jacket is ninety-nine yuan.',
    stem: '听句子，选出你听到的价格',
    answer: '99 元', distractors: ['19 元', '90 元', '909 元'],
    explain: 'ninety-nine 是 99；nineteen 是 19，ninety 是 90。',
    cn: '这件夹克九十九元。'
  },
  {
    subtype: 'number', level: 5, difficulty: 3, theme: 'school',
    audio: 'About two hundred and fifty people came to the show.',
    stem: '听句子，选出你听到的数字',
    answer: '250', distractors: ['215', '205', '2500'],
    explain: 'two hundred and fifty 是 250；two hundred and fifteen 是 215。',
    cn: '大约有二百五十人来看演出。'
  },
  {
    subtype: 'number', level: 6, difficulty: 3, theme: 'school',
    audio: 'There are one thousand two hundred books in the library.',
    stem: '听句子，选出你听到的数字',
    answer: '1200', distractors: ['1020', '1120', '12000'],
    explain: 'one thousand two hundred 是 1200；one thousand and twenty 是 1020。',
    cn: '图书馆里有一千二百本书。'
  },

  /* ============================ 辨音 ============================ */
  {
    subtype: 'minimal', level: 1, difficulty: 2, theme: 'animal',
    audio: 'sheep', word: 'sheep', phonetic: '/ʃiːp/',
    stem: '听录音，选出你听到的单词（注意长短音）',
    answer: 'sheep', distractors: ['ship', 'shop', 'sharp'],
    explain: 'sheep /ʃiːp/ 是「绵羊」，元音是长音 /iː/；ship /ʃɪp/ 是「轮船」，元音是短音 /ɪ/，只差元音长短。'
  },
  {
    subtype: 'minimal', level: 1, difficulty: 2, theme: 'animal',
    audio: 'cat', word: 'cat', phonetic: '/kæt/',
    stem: '听录音，选出你听到的单词（注意尾音）',
    answer: 'cat', distractors: ['cap', 'cut', 'hat'],
    explain: 'cat /kæt/ 结尾是 /t/；cap /kæp/ 结尾是 /p/，cut /kʌt/ 中间是 /ʌ/。'
  },
  {
    subtype: 'minimal', level: 2, difficulty: 1, theme: 'food',
    audio: 'pear', word: 'pear', phonetic: '/peə/',
    stem: '听录音，选出你听到的单词（注意第一个音）',
    answer: 'pear', distractors: ['bear', 'poor', 'pair'],
    explain: 'pear /peə/ 是「梨」；bear /beə/ 是「熊」，两个词只差第一个辅音 /p/ 与 /b/。'
  },
  {
    subtype: 'minimal', level: 2, difficulty: 2, theme: 'study',
    audio: 'three', word: 'three', phonetic: '/θriː/',
    stem: '听录音，选出你听到的单词（注意咬舌音）',
    answer: 'three', distractors: ['tree', 'free', 'throw'],
    explain: 'three /θriː/ 开头是咬舌音 /θ/；tree /triː/ 开头是 /tr/，free /friː/ 开头是 /fr/。'
  },
  {
    subtype: 'minimal', level: 2, difficulty: 2, theme: 'action',
    audio: 'walk', word: 'walk', phonetic: '/wɔːk/',
    stem: '听录音，选出你听到的单词（注意元音）',
    answer: 'walk', distractors: ['work', 'wake', 'word'],
    explain: 'walk /wɔːk/ 是「走」，元音 /ɔː/；work /wɜːk/ 是「工作」，元音 /ɜː/。'
  },
  {
    subtype: 'minimal', level: 2, difficulty: 3, theme: 'school',
    audio: 'thirteen', word: 'thirteen', phonetic: '/ˌθɜːˈtiːn/',
    stem: '听录音，选出你听到的单词（注意重音）',
    answer: 'thirteen', distractors: ['thirty', 'third', 'thirsty'],
    explain: 'thirteen /ˌθɜːˈtiːn/ 是 13，重音在后；thirty /ˈθɜːti/ 是 30，重音在前。'
  },
  {
    subtype: 'minimal', level: 3, difficulty: 2, theme: 'action',
    audio: 'mouth', word: 'mouth', phonetic: '/maʊθ/',
    stem: '听录音，选出你听到的单词（注意尾音）',
    answer: 'mouth', distractors: ['mouse', 'month', 'math'],
    explain: 'mouth /maʊθ/ 是「嘴」，结尾是咬舌音 /θ/；mouse /maʊs/ 是「老鼠」，结尾是 /s/。'
  },
  {
    subtype: 'minimal', level: 3, difficulty: 2, theme: 'animal',
    audio: 'horse', word: 'horse', phonetic: '/hɔːs/',
    stem: '听录音，选出你听到的单词（注意元音）',
    answer: 'horse', distractors: ['house', 'mouse', 'mouth'],
    explain: 'horse /hɔːs/ 是「马」；house /haʊs/ 是「房子」，两个词元音不同。'
  },
  {
    subtype: 'minimal', level: 3, difficulty: 3, theme: 'school',
    audio: 'light', word: 'light', phonetic: '/laɪt/',
    stem: '听录音，选出你听到的单词（注意第一个音）',
    answer: 'light', distractors: ['right', 'night', 'late'],
    explain: 'light /laɪt/ 开头是 /l/；right /raɪt/ 开头是 /r/，night /naɪt/ 开头是 /n/。'
  },
  {
    subtype: 'minimal', level: 4, difficulty: 2, theme: 'school',
    audio: 'white', word: 'white', phonetic: '/waɪt/',
    stem: '听录音，选出你听到的单词（注意第一个音）',
    answer: 'white', distractors: ['wide', 'write', 'wait'],
    explain: 'white /waɪt/ 开头是 /w/ + /aɪ/；write /raɪt/ 开头是 /r/；wide /waɪd/ 结尾是 /d/。'
  },
  {
    subtype: 'minimal', level: 4, difficulty: 2, theme: 'school',
    audio: 'seventeen', word: 'seventeen', phonetic: '/ˌsevənˈtiːn/',
    stem: '听录音，选出你听到的单词（注意重音）',
    answer: 'seventeen', distractors: ['seventy', 'seven', 'seventh'],
    explain: 'seventeen /ˌsevənˈtiːn/ 是 17，重音在后；seventy /ˈsevənti/ 是 70，重音在前。'
  },
  {
    subtype: 'minimal', level: 4, difficulty: 3, theme: 'family',
    audio: 'angry', word: 'angry', phonetic: '/ˈæŋɡri/',
    stem: '听录音，选出你听到的单词（注意第一个音节）',
    answer: 'angry', distractors: ['hungry', 'hurry', 'carry'],
    explain: 'angry /ˈæŋɡri/ 是「生气的」；hungry /ˈhʌŋɡri/ 是「饿的」，只差第一个元音。'
  },
  {
    subtype: 'minimal', level: 5, difficulty: 2, theme: 'school',
    audio: 'quiet', word: 'quiet', phonetic: '/ˈkwaɪət/',
    stem: '听录音，选出你听到的单词（注意音节数）',
    answer: 'quiet', distractors: ['quite', 'quit', 'queen'],
    explain: 'quiet /ˈkwaɪət/ 是「安静的」，两个音节；quite /kwaɪt/ 是「相当」，一个音节。'
  },
  {
    subtype: 'minimal', level: 5, difficulty: 3, theme: 'food',
    audio: 'cook', word: 'cook', phonetic: '/kʊk/',
    stem: '听录音，选出你听到的单词（注意元音）',
    answer: 'cook', distractors: ['coke', 'cake', 'clock'],
    explain: 'cook /kʊk/ 元音是短音 /ʊ/；coke /kəʊk/ 是「可乐」，cake /keɪk/ 是「蛋糕」。'
  },
  {
    subtype: 'minimal', level: 5, difficulty: 2, theme: 'weather',
    audio: 'south', word: 'south', phonetic: '/saʊθ/',
    stem: '听录音，选出你听到的单词（注意第一个音）',
    answer: 'south', distractors: ['mouse', 'mouth', 'sauce'],
    explain: 'south /saʊθ/ 是「南方」，开头是 /s/；mouth /maʊθ/ 是「嘴」，开头是 /m/。'
  },
  {
    subtype: 'minimal', level: 6, difficulty: 3, theme: 'advanced',
    audio: 'world', word: 'world', phonetic: '/wɜːld/',
    stem: '听录音，选出你听到的单词（注意中间的音）',
    answer: 'world', distractors: ['word', 'would', 'wall'],
    explain: 'world /wɜːld/ 是「世界」，中间有 /l/；word /wɜːd/ 是「单词」，没有 /l/。'
  },
  {
    subtype: 'minimal', level: 6, difficulty: 3, theme: 'study',
    audio: 'think', word: 'think', phonetic: '/θɪŋk/',
    stem: '听录音，选出你听到的单词（注意咬舌音）',
    answer: 'think', distractors: ['sink', 'thick', 'thing'],
    explain: 'think /θɪŋk/ 开头是咬舌音 /θ/，结尾是 /ŋk/；sink /sɪŋk/ 开头是 /s/，think 与 sink 只差第一个音。'
  },
  {
    subtype: 'meaning', level: 6, difficulty: 3, theme: 'advanced',
    audio: 'experiment', word: 'experiment', phonetic: '/ɪkˈsperɪmənt/',
    stem: '听录音，选出这个单词的中文意思',
    answer: '实验', distractors: ['设备', '环境', '娱乐'],
    explain: '录音读的是 experiment「实验」，do an experiment 做实验；equipment 设备，environment 环境。'
  }
];

/* ------------------------------ 组装 ------------------------------ */

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i += 1) {
    h = (h * 31 + str.charCodeAt(i)) % 100000;
  }
  return h;
}

function rotate(list, offset) {
  const n = list.length;
  if (!n) return [];
  const k = offset % n;
  return list.slice(k).concat(list.slice(0, k));
}

/**
 * 把一行原始数据组装成可直接下发的题目：
 * 补齐 ID、题型/难度/主题文案、选项轮转结果与正确答案位置。
 */
function materialize(row, index) {
  const id = 'L' + String(index + 1).padStart(3, '0');
  const subtype = SUBTYPE_MAP[row.subtype];
  const letters = 'ABCD';
  const raw = [{ text: row.answer, correct: true }].concat(
    row.distractors.map((text) => ({ text, correct: false }))
  );
  const rotated = rotate(raw, hash(id + row.subtype) % raw.length);
  const options = rotated.map((o, i) => ({
    letter: letters.charAt(i),
    text: o.text,
    correct: o.correct
  }));
  const answerIndex = options.findIndex((o) => o.correct);
  return {
    id,
    subtype: row.subtype,
    subtypeLabel: subtype ? subtype.label : row.subtype,
    kind: subtype ? subtype.kind : 'word',
    level: row.level,
    difficulty: row.difficulty,
    difficultyLabel: DIFFICULTY[row.difficulty] || '基础',
    theme: row.theme,
    themeLabel: bank.themeLabel[row.theme] || '',
    audioText: row.audio,
    script: row.script || row.audio,
    cnScript: row.cn || '',
    stem: row.stem,
    word: row.word || '',
    phonetic: row.phonetic || '',
    options,
    answerIndex,
    answerText: row.answer,
    answerLetter: options[answerIndex] ? options[answerIndex].letter : '',
    explain: row.explain
  };
}

const ITEMS = RAW.map(materialize);

function bySubtype(key) {
  return ITEMS.filter((x) => x.subtype === key);
}

/** 统计：题型 / 难度 / 级别 / 主题各维度题量 */
function stats() {
  const pack = (key) => {
    const out = {};
    ITEMS.forEach((x) => {
      out[x[key]] = (out[x[key]] || 0) + 1;
    });
    return out;
  };
  return {
    total: ITEMS.length,
    subtype: pack('subtype'),
    difficulty: pack('difficulty'),
    level: pack('level'),
    theme: pack('theme')
  };
}

/** 题干/原文/答案/解析 全文匹配（教师检索题库用） */
function match(item, keyword) {
  const k = String(keyword || '').trim().toLowerCase();
  if (!k) return true;
  return [item.stem, item.audioText, item.answerText, item.explain, item.word, item.subtypeLabel]
    .join(' ')
    .toLowerCase()
    .indexOf(k) >= 0;
}

module.exports = {
  SUBTYPES,
  DIFFICULTY,
  RAW,
  ITEMS,
  stats,
  bySubtype,
  match,
  materialize
};
