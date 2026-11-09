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

const CLASS_INFO = {
  id: 'C302',
  name: '三（2）班',
  grade: '三年级',
  teacher: '王雅静',
  inviteCode: 'A7K2P9QX',
  studentCount: 45
};

/** 班级学生明细（P12）：level 当前级别 / progress 本级进度 / mastered 掌握词数 / wrong 未掌握错题 */
const CLASS_STUDENTS = [
  { id: 'U001', name: '陈知远', level: 5, progress: 92, mastered: 166, wrong: 3, ability: 'A', warning: 0, rate: 0.94 },
  { id: 'U002', name: '周雨桐', level: 4, progress: 88, mastered: 142, wrong: 5, ability: 'A', warning: 0, rate: 0.91 },
  { id: 'U003', name: '林小满', level: 3, progress: 81, mastered: 128, wrong: 7, ability: 'B', warning: 0, rate: 0.78 },
  { id: 'U004', name: '赵一诺', level: 4, progress: 76, mastered: 131, wrong: 9, ability: 'B', warning: 0, rate: 0.80 },
  { id: 'U005', name: '孙铭泽', level: 3, progress: 74, mastered: 118, wrong: 11, ability: 'B', warning: 0, rate: 0.77 },
  { id: 'U006', name: '吴思远', level: 3, progress: 69, mastered: 110, wrong: 13, ability: 'C', warning: 0, rate: 0.68 },
  { id: 'U007', name: '郑可欣', level: 2, progress: 85, mastered: 96, wrong: 6, ability: 'C', warning: 0, rate: 0.66 },
  { id: 'U008', name: '黄子谦', level: 2, progress: 63, mastered: 78, wrong: 18, ability: 'C', warning: 1, rate: 0.58 },
  { id: 'U009', name: '刘梓萱', level: 3, progress: 58, mastered: 92, wrong: 21, ability: 'D', warning: 1, rate: 0.52 },
  { id: 'U010', name: '何俊熙', level: 2, progress: 47, mastered: 61, wrong: 26, ability: 'D', warning: 1, rate: 0.48 },
  { id: 'U011', name: '马嘉言', level: 1, progress: 72, mastered: 42, wrong: 9, ability: 'C', warning: 0, rate: 0.63 },
  { id: 'U012', name: '徐安琪', level: 1, progress: 40, mastered: 24, wrong: 15, ability: 'D', warning: 1, rate: 0.45 }
];

/** 近 7 天班级平均正确率（P12 概览） */
const CLASS_TREND = [
  { date: '10-27', rate: 0.71 },
  { date: '10-28', rate: 0.74 },
  { date: '10-29', rate: 0.69 },
  { date: '10-30', rate: 0.76 },
  { date: '10-31', rate: 0.73 },
  { date: '11-01', rate: 0.79 },
  { date: '11-02', rate: 0.77 }
];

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

/** 演示用绑定码（真实环境由服务端校验） */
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
  CLASS_INFO,
  CLASS_STUDENTS,
  CLASS_TREND,
  ROLE_OPTIONS,
  BIND_CODES
};
