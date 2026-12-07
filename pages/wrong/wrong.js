const api = require('../../services/api');
const audio = require('../../utils/audio');

const MASTER_FILTERS = [
  { key: 'all', label: '全部' },
  { key: '0', label: '未掌握' },
  { key: '1', label: '已掌握' }
];

/**
 * 题型一级筛选（v1.9.35）
 *
 * 「中→英」与「英→中」合并成一个「翻译」入口 —— 学生想找的是「翻译类错题」，
 * 具体方向属于二级条件，放在展开的副行里选。
 */
const TYPE_FILTERS = [
  { key: '', label: '全部题型' },
  { key: 'trans', label: '翻译' },
  { key: '2', label: '拼写' },
  { key: '3', label: '听音' }
];

/** 「翻译」的二级：中→英（type 1）/ 英→中（type 4），空 key = 两个方向都要 */
const DIR_FILTERS = [
  { key: '', label: '全部方向' },
  { key: '1', label: '中→英' },
  { key: '4', label: '英→中' }
];

/** 由听力题型生成二级筛选：首项是「全部听音」，其余来自题库（接口回填） */
function buildListenFilters(subtypes) {
  return [{ key: '', label: '全部听音' }].concat(
    (subtypes || []).map((x) => ({ key: x.key, label: x.label }))
  );
}

Page({
  data: {
    role: 1,
    masterFilters: MASTER_FILTERS,
    typeFilters: TYPE_FILTERS,
    masterKey: '0',
    typeKey: '',
    // 二级筛选（v1.9.35）：只在「翻译」「听音」下展开
    subKey: '',
    subFilters: [],
    subTitle: '',
    // 听力题型清单由接口回填（来自内置听力题库），页面不写死
    listenSubtypes: [],
    list: [],
    total: 0,
    unmastered: 0,
    retryable: 0,
    masteredTotal: 0,
    loading: true,
    // 是否在用题型筛选（空态文案据此区分「没有错题」和「筛掉了」）
    typeFiltered: false,
    detail: null,
    detailVisible: false,
    retrying: false
  },

  onShow() {
    const app = getApp();
    if (app.globalData.role) this.setData({ role: app.globalData.role });
    this.load();
  },

  load() {
    this.setData({ loading: true });
    const params = {};
    if (this.data.masterKey !== 'all') params.mastered = Number(this.data.masterKey);

    // 题型：翻译 = types[1,4]（或按方向收窄），听音 = type 3（可再带子题型）
    const typeKey = this.data.typeKey;
    const subKey = this.data.subKey;
    if (typeKey === 'trans') {
      if (subKey) params.type = Number(subKey);
      else params.types = [1, 4];
    } else if (typeKey === '3') {
      params.type = 3;
      if (subKey) params.subtype = subKey;
    } else if (typeKey) {
      params.type = Number(typeKey);
    }

    api.wrongList(params).then((res) => {
      if (res.code !== 0) {
        this.setData({ loading: false });
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      const patch = {
        list: res.data.list,
        total: res.data.total,
        unmastered: res.data.unmastered,
        retryable: res.data.retryable === undefined ? res.data.unmastered : res.data.retryable,
        masteredTotal: res.data.masteredTotal,
        loading: false,
        // 题型清单随列表一起回来：第一次加载就能渲染，不额外发请求
        typeFiltered: !!typeKey
      };
      if (Array.isArray(res.data.listenSubtypes) && res.data.listenSubtypes.length) {
        patch.listenSubtypes = res.data.listenSubtypes;
        // 正在「听音」下：题型清单变了要同步二级行，避免出现已选但已不存在的题型
        if (this.data.typeKey === '3') {
          const subs = buildListenFilters(res.data.listenSubtypes);
          patch.subFilters = subs;
          if (this.data.subKey && !subs.some((x) => x.key === this.data.subKey)) {
            patch.subKey = '';
            // 选中的题型已不存在：这次请求得按「全部听音」重来
            this.setData(patch, () => this.load());
            return;
          }
        }
      }
      this.setData(patch);
    });
  },

  pickMaster(e) {
    this.setData({ masterKey: e.currentTarget.dataset.key }, () => this.load());
  },

  /**
   * 一级题型切换：同时决定二级行展开什么、并把二级条件清空。
   * 不清空的话，「翻译·英译中」切到「听音」会带着 `subKey=4` 去查听力题，必然空列表。
   */
  pickType(e) {
    const key = e.currentTarget.dataset.key || '';
    if (key === this.data.typeKey) return;
    const next = { typeKey: key, subKey: '' };
    if (key === 'trans') {
      next.subFilters = DIR_FILTERS;
      next.subTitle = '方向';
    } else if (key === '3') {
      next.subFilters = buildListenFilters(this.data.listenSubtypes);
      next.subTitle = '听力题型';
    } else {
      next.subFilters = [];
      next.subTitle = '';
    }
    this.setData(next, () => this.load());
  },

  /** 二级条件：只改条件本身，不关列表、不重置一级 */
  pickSub(e) {
    const key = e.currentTarget.dataset.key || '';
    if (key === this.data.subKey) return;
    this.setData({ subKey: key }, () => this.load());
  },

  /** 空态里的「清除题型筛选」：回到全部题型（保留掌握状态筛选） */
  resetTypeFilter() {
    if (!this.data.typeKey) return;
    this.setData({ typeKey: '', subKey: '', subFilters: [], subTitle: '' }, () => this.load());
  },

  openDetail(e) {
    const id = e.currentTarget.dataset.id;
    const detail = this.data.list.find((x) => x.id === id);
    if (!detail) return;
    this.setData({ detail, detailVisible: true });
  },

  closeDetail() {
    this.setData({ detailVisible: false });
  },

  playDetail() {
    if (!this.data.detail) return;
    audio.speak({ audio: this.data.detail.audio, word: this.data.detail.word }, {
      onError: (msg, code) => {
        wx.showToast({
          title: code === 'empty' ? '暂未接入发音，已模拟播放' : msg + '，请检查网络后重试',
          icon: 'none'
        });
      }
    });
  },

  onHide() {
    audio.stop();
  },

  startRetry() {
    if (this.data.retrying) return;
    if (!this.data.retryable) {
      // 听力错题没有单词库条目，只能回听力专练巩固
      wx.showToast({
        title: this.data.unmastered ? '听力错题请在听力专练中继续巩固' : '暂无未掌握错题',
        icon: 'none'
      });
      return;
    }
    this.setData({ retrying: true });
    api.retryWrong({}).then((res) => {
      this.setData({ retrying: false });
      if (res.code !== 0) {
        wx.showToast({ title: res.message, icon: 'none' });
        return;
      }
      try {
        wx.setStorageSync('pe_practice', {
          mode: 'retry',
          sessionId: res.data.sessionId,
          questions: res.data.questions,
          total: res.data.total
        });
      } catch (e) {
        /* 忽略 */
      }
      wx.navigateTo({ url: '/pages/train/train?mode=retry' });
    });
  }
});
