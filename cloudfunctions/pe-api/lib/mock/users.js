/**
 * mock/users.js —— 用户、班级与班级学情（模拟数据）
 *
 * 角色约定（PRD 2.1 / R1）：三类账号角色 Role = 1 学生 / 2 教师 / 3 家长；
 * 「教研员」不单独注册，作为教师账号上的 isAuditor 权限位实现。
 */

const STUDENT = {
  id: 'U202610130001',
  role: 1,
  name: '林小满',
  avatar: '满',
  school: '阳光小学',
  className: '三（2）班',
  level: 3,
  streak: 12,
  joinDate: '2026-09-01',
  bindCode: 'STU-8821',
  phone: '138****5678'
};

const TEACHER = {
  id: 'U202609010002',
  role: 2,
  name: '王雅静',
  avatar: '王',
  school: '阳光小学',
  className: '三（2）班',
  isAuditor: true,
  teacherCode: 'TCH-3021',
  phone: '139****2233'
};

const PARENT = {
  id: 'U202609200003',
  role: 3,
  name: '林女士',
  avatar: '林',
  school: '阳光小学',
  className: '三（2）班',
  childId: STUDENT.id,
  childName: STUDENT.name,
  phone: '138****5678'
};

/**
 * 班级档案（种子数据）：学生人数不再写死，运行时由 USER 表实时统计。
 * 多班级时在此追加即可，班级页会按当前账号所在班展示。
 */
const CLASSES = [
  {
    id: 'C302',
    teacherId: TEACHER.id,
    name: '三（2）班',
    grade: '三年级',
    teacher: '王雅静',
    inviteCode: 'A7K2P9QX'
  }
];

const CLASS_INFO = CLASSES[0];

/** 登录页角色卡（P01） */
const ROLE_OPTIONS = [
  {
    role: 1,
    name: '我是学生',
    desc: '按级学词、做测试、收错题',
    hint: '需要班级邀请码',
    icon: 'book'
  },
  {
    role: 2,
    name: '我是老师',
    desc: '维护词库、看班级学情',
    hint: '需要教师码',
    icon: 'chart'
  },
  {
    role: 3,
    name: '我是家长',
    desc: '查看孩子的学情报告',
    hint: '需要学生绑定码',
    icon: 'user'
  }
];

/** 本地离线模式的绑定码（线上由服务端按账号校验，不下发给客户端） */
const BIND_CODES = {
  1: 'A7K2P9QX',
  2: 'TCH-3021',
  3: 'STU-8821'
};

const USERS = { 1: STUDENT, 2: TEACHER, 3: PARENT };

module.exports = {
  STUDENT,
  TEACHER,
  PARENT,
  USERS,
  CLASSES,
  CLASS_INFO,
  ROLE_OPTIONS,
  BIND_CODES
};
