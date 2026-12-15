const pool = require('../config/db');

// Helper to format currency in Indian numbering format
function formatINR(amount) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

// Helper to format relative or clean date time
function formatActivityTime(date) {
  if (!date) return 'Just now';
  const d = new Date(date);
  if (isNaN(d.getTime())) return 'Recently';

  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins} min${diffMins > 1 ? 's' : ''} ago`;
  if (diffHours < 24) return `${diffHours} hr${diffHours > 1 ? 's' : ''} ago`;
  if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`;

  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// GET /api/admin/dashboard/stats
async function getDashboardStats(req, res) {
  try {
    const userRole = (req.admin?.role || '').toLowerCase();
    const isTrainer = userRole === 'trainer';

    // 1. Attendance Statistics for Today (Common to all roles)
    const [memberPunchesToday] = await pool.query(`
      SELECT 
        COUNT(DISTINCT user_id) as memberCheckinsToday,
        COUNT(*) as totalMemberPunchesToday
      FROM member_attendance_logs
      WHERE date = CURDATE()
    `);
    const memberCheckinsToday = Number(memberPunchesToday[0]?.memberCheckinsToday) || 0;
    const totalMemberPunchesToday = Number(memberPunchesToday[0]?.totalMemberPunchesToday) || 0;

    const [staffPunchesToday] = await pool.query(`
      SELECT 
        COUNT(DISTINCT staff_id) as staffCheckinsToday,
        COUNT(*) as totalStaffPunchesToday
      FROM staff_attendance_logs
      WHERE date = CURDATE()
    `);
    const staffCheckinsToday = Number(staffPunchesToday[0]?.staffCheckinsToday) || 0;
    const totalStaffPunchesToday = Number(staffPunchesToday[0]?.totalStaffPunchesToday) || 0;

    const totalCheckinsToday = memberCheckinsToday + staffCheckinsToday;

    // Recent Attendance Logs
    const [recentMemberLogs] = await pool.query(`
      SELECT 
        id, member_name, punch_type, punch_time, created_at
      FROM member_attendance_logs
      ORDER BY punch_time DESC
      LIMIT 8
    `);

    const [recentStaffLogs] = await pool.query(`
      SELECT 
        id, staff_name, staff_role, punch_type, punch_time, created_at
      FROM staff_attendance_logs
      ORDER BY punch_time DESC
      LIMIT 8
    `);

    const combinedActivity = [];

    // Map member attendance
    for (const m of recentMemberLogs) {
      combinedActivity.push({
        id: `matt-${m.id}`,
        member: m.member_name || 'Athlete Member',
        action: `Checked ${m.punch_type} via Gym QR Scanner`,
        time: formatActivityTime(m.punch_time),
        timestamp: new Date(m.punch_time).getTime(),
        status: m.punch_type === 'IN' ? 'Active' : 'Completed',
        type: 'attendance',
      });
    }

    // Map staff attendance
    for (const s of recentStaffLogs) {
      combinedActivity.push({
        id: `satt-${s.id}`,
        member: `${s.staff_name} (${s.staff_role})`,
        action: `Shift Check-${s.punch_type}`,
        time: formatActivityTime(s.punch_time),
        timestamp: new Date(s.punch_time).getTime(),
        status: s.punch_type === 'IN' ? 'Active' : 'Completed',
        type: 'staff_attendance',
      });
    }

    // TRAINER ROLE: Return strictly personal attendance & shift data for this trainer ONLY.
    // Do NOT expose facility-wide floor check-ins, other staff shifts, member totals, or revenue.
    if (isTrainer) {
      const trainerId = req.admin.id;

      const [myTodayPunches] = await pool.query(`
        SELECT id, punch_type, punch_time, DATE_FORMAT(punch_time, '%h:%i %p') as time_formatted
        FROM staff_attendance_logs
        WHERE staff_id = ? AND date = CURDATE()
        ORDER BY punch_time ASC
      `, [trainerId]);

      // Calculate today's worked hours & live status for this trainer
      let todayMs = 0;
      let lastIn = null;
      for (const p of myTodayPunches) {
        const t = new Date(p.punch_time).getTime();
        if (isNaN(t)) continue;
        if (p.punch_type === 'IN') {
          lastIn = t;
        } else if (p.punch_type === 'OUT' && lastIn) {
          todayMs += Math.max(0, t - lastIn);
          lastIn = null;
        }
      }
      const isCurrentlyIn = Boolean(lastIn);
      if (isCurrentlyIn && lastIn) {
        todayMs += Math.max(0, Date.now() - lastIn);
      }
      const todayMinutes = Math.floor(todayMs / (1000 * 60));
      const todayFormatted = `${Math.floor(todayMinutes / 60)} hrs ${todayMinutes % 60} mins`;

      const statusToday = myTodayPunches.length === 0
        ? 'NOT PUNCHED'
        : isCurrentlyIn
        ? 'CHECKED IN'
        : 'CHECKED OUT';
      const firstInToday = myTodayPunches.find((p) => p.punch_type === 'IN');

      const [myMonthStats] = await pool.query(`
        SELECT
          COUNT(DISTINCT date) as daysPresentThisMonth,
          COUNT(*) as punchesThisMonth
        FROM staff_attendance_logs
        WHERE staff_id = ?
          AND date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
      `, [trainerId]);

      const daysPresentThisMonth = Number(myMonthStats[0]?.daysPresentThisMonth) || 0;
      const punchesThisMonth = Number(myMonthStats[0]?.punchesThisMonth) || 0;

      const [myRecentPunches] = await pool.query(`
        SELECT
          id, punch_type, punch_time,
          DATE_FORMAT(punch_time, '%h:%i %p') as time_formatted,
          DATE_FORMAT(date, '%Y-%m-%d') as date_formatted
        FROM staff_attendance_logs
        WHERE staff_id = ?
        ORDER BY punch_time DESC
        LIMIT 10
      `, [trainerId]);

      const personalActivity = myRecentPunches.map((p) => ({
        id: `my-punch-${p.id}`,
        member: req.admin.name || 'You',
        action: `Shift Check-${p.punch_type} (${p.date_formatted} • ${p.time_formatted})`,
        time: formatActivityTime(p.punch_time),
        timestamp: new Date(p.punch_time).getTime(),
        status: p.punch_type === 'IN' ? 'Active' : 'Completed',
        type: 'staff_attendance',
      }));

      const trainerStatsCards = [
        {
          id: 'my_status',
          name: 'My Shift Status',
          value: statusToday,
          change: firstInToday ? `Clocked in at ${firstInToday.time_formatted}` : 'Not clocked in yet today',
          trend: 'up',
          href: '/dashboard/attendance',
        },
        {
          id: 'my_hours',
          name: 'Hours Worked Today',
          value: todayFormatted,
          change: `${myTodayPunches.length} punch${myTodayPunches.length !== 1 ? 'es' : ''} today`,
          trend: 'up',
          href: '/dashboard/attendance',
        },
        {
          id: 'my_days',
          name: 'Days Present (Month)',
          value: daysPresentThisMonth.toLocaleString(),
          change: 'Your attendance days this month',
          trend: 'up',
          href: '/dashboard/attendance',
        },
        {
          id: 'my_punches',
          name: 'My Punches (Month)',
          value: punchesThisMonth.toLocaleString(),
          change: 'Your IN / OUT punches this month',
          trend: 'up',
          href: '/dashboard/attendance',
        },
      ];

      return res.status(200).json({
        success: true,
        data: {
          stats: trainerStatsCards,
          summary: {
            todayPunchesCount: myTodayPunches.length,
            daysPresentThisMonth,
            punchesThisMonth,
            isCurrentlyIn,
          },
          recentActivity: personalActivity,
        },
      });
    }

    // ADMIN / SUPERADMIN / RECEPTIONIST ROLES
    // 2. Members Statistics
    const [userRows] = await pool.query(`
      SELECT 
        COUNT(*) as totalMembers,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as activeMembers,
        SUM(CASE WHEN created_at >= DATE_FORMAT(NOW(), '%Y-%m-01') THEN 1 ELSE 0 END) as newMembersThisMonth
      FROM users
    `);
    const totalMembers = Number(userRows[0]?.totalMembers) || 0;
    const activeMembers = Number(userRows[0]?.activeMembers) || 0;
    const newMembersThisMonth = Number(userRows[0]?.newMembersThisMonth) || 0;

    // 3. Subscriptions Statistics
    const [membershipRows] = await pool.query(`
      SELECT 
        COUNT(*) as totalMemberships,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as activeMemberships,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pendingMemberships,
        SUM(CASE WHEN status = 'paused' THEN 1 ELSE 0 END) as pausedMemberships
      FROM memberships
    `);
    const totalMemberships = Number(membershipRows[0]?.totalMemberships) || 0;
    const activeMemberships = Number(membershipRows[0]?.activeMemberships) || 0;
    const pendingMemberships = Number(membershipRows[0]?.pendingMemberships) || 0;
    const pausedMemberships = Number(membershipRows[0]?.pausedMemberships) || 0;

    // 4. Revenue from Approved Subscription Orders
    const [orderRows] = await pool.query(`
      SELECT amount, status, created_at, reviewed_at
      FROM subscription_orders
      WHERE status = 'approved'
    `);

    let totalRevenue = 0;
    let monthlyRevenue = 0;
    const currentMonthKey = new Date().toISOString().slice(0, 7); // 'YYYY-MM'

    for (const ord of orderRows) {
      const rawNum = parseInt((ord.amount || '').replace(/[^0-9]/g, ''), 10) || 0;
      totalRevenue += rawNum;

      const orderMonth = ord.created_at ? new Date(ord.created_at).toISOString().slice(0, 7) : null;
      if (orderMonth === currentMonthKey) {
        monthlyRevenue += rawNum;
      }
    }

    // 5. Orders Activity
    const [recentOrders] = await pool.query(`
      SELECT 
        so.id, so.order_id, so.type, so.plan_title, so.amount, so.status, so.created_at,
        u.name as member_name
      FROM subscription_orders so
      LEFT JOIN users u ON u.id = so.user_id
      ORDER BY so.created_at DESC
      LIMIT 8
    `);

    for (const o of recentOrders) {
      let actionText = '';
      if (o.type === 'new_subscription') actionText = `New Pass: ${o.plan_title} (${o.amount})`;
      else if (o.type === 'extension') actionText = `Pass Extension: ${o.plan_title} (${o.amount})`;
      else if (o.type === 'renewal') actionText = `Pass Renewal: ${o.plan_title} (${o.amount})`;
      else actionText = `Order: ${o.plan_title} (${o.amount})`;

      combinedActivity.push({
        id: `ord-${o.id}`,
        member: o.member_name || 'Athlete Member',
        action: actionText,
        time: formatActivityTime(o.created_at),
        timestamp: new Date(o.created_at).getTime(),
        status: o.status === 'approved' ? 'Completed' : o.status === 'pending' ? 'Pending Review' : 'Rejected',
        type: 'subscription',
      });
    }

    // Sort combined activity by newest first
    combinedActivity.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    // Structured Stats Array for Admin Cards
    const statsCards = [
      {
        id: 'members',
        name: 'Total Members',
        value: totalMembers.toLocaleString(),
        change: `${activeMembers} active member${activeMembers !== 1 ? 's' : ''}`,
        trend: 'up',
        href: '/dashboard/members',
      },
      {
        id: 'subscriptions',
        name: 'Active Subscriptions',
        value: activeMemberships.toLocaleString(),
        change: `${activeMemberships} of ${totalMemberships} active`,
        trend: 'up',
        href: '/dashboard/subscriptions',
      },
      {
        id: 'revenue',
        name: 'Monthly Revenue',
        value: formatINR(monthlyRevenue),
        change: `Total revenue: ${formatINR(totalRevenue)}`,
        trend: 'up',
        href: '/dashboard/subscriptions',
      },
      {
        id: 'checkins',
        name: "Today's Check-ins",
        value: totalCheckinsToday.toLocaleString(),
        change: `${memberCheckinsToday} member${memberCheckinsToday !== 1 ? 's' : ''}, ${staffCheckinsToday} staff`,
        trend: 'up',
        href: '/dashboard/attendance',
      },
    ];

    return res.status(200).json({
      success: true,
      data: {
        stats: statsCards,
        summary: {
          totalMembers,
          activeMembers,
          newMembersThisMonth,
          totalMemberships,
          activeMemberships,
          pendingMemberships,
          pausedMemberships,
          monthlyRevenue,
          monthlyRevenueFormatted: formatINR(monthlyRevenue),
          totalRevenue,
          totalRevenueFormatted: formatINR(totalRevenue),
          memberCheckinsToday,
          totalMemberPunchesToday,
          staffCheckinsToday,
          totalStaffPunchesToday,
          totalCheckinsToday,
        },
        recentActivity: combinedActivity.slice(0, 8),
      },
    });
  } catch (error) {
    console.error('Error fetching dashboard stats:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve dashboard statistics.',
    });
  }
}

module.exports = {
  getDashboardStats,
};
