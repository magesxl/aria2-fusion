let aria2Config;
let listRefreshTimer;
let listRefreshing = false;
let configGeneration = 0;
const downloadRows = new Map();

document.addEventListener('DOMContentLoaded', async () => {
  setupEventListeners();
  let initialConfig;
  try {
    initialConfig = await readAria2Config();
  } catch {
    showErrorToast('无法读取 Aria2 设置');
    return;
  }
  applySettings(initialConfig);
  fillSettingsForm(aria2Config);

  initHeartbeatChart();
  window.addEventListener('resize', () => {
    document.getElementById('downloadHeartbeat').style.height = '24px';
    heartbeatChart?.resize();
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (!affectsAria2Config(changes, area)) return;
    try {
      applySettings(await readAria2Config());
    } catch {
      showErrorToast('无法读取 Aria2 设置');
    }
  });
});

// 全局变量
let heartbeatChart; // 图表对象
let speedHistory = [0]; // 历史速度数据，初始化为一个点
let speedMonitorInterval; // 定时器ID
let speedRequestPending = false;
let lastBadgeCount;
const MAX_DATA_POINTS = 30; // 数据点数量
let clickTooltip = null; // 点击提示元素

// 初始化下载速度图表
function initHeartbeatChart() {
  const canvas = document.getElementById('downloadHeartbeat');
  const ctx = canvas.getContext('2d');

  // 确保canvas高度与容器高度一致
  canvas.style.height = '24px';
  canvas.height = 24;

  // 创建渐变背景 - 使用蓝色主题，更醒目清晰
  const gradient = ctx.createLinearGradient(0, 0, 0, 24);
  gradient.addColorStop(0, 'rgba(59, 130, 246, 0.6)');   // 蓝色顶部
  gradient.addColorStop(0.6, 'rgba(59, 130, 246, 0.2)'); // 蓝色中部
  gradient.addColorStop(1, 'rgba(59, 130, 246, 0.05)');  // 蓝色底部

  // 初始数据配置 - 设置为单点模式
  const data = {
    labels: [''],
    datasets: [{
      data: [0], // 初始单点数据
      borderColor: '#3B82F6', // 蓝色线条
      borderWidth: 2, // 稍粗的线条更清晰
      backgroundColor: gradient,
      tension: 0.3, // 平滑程度
      fill: true,
      pointRadius: 4, // 初始点要清晰可见
      pointHoverRadius: 5,
      pointBackgroundColor: '#3B82F6',
      pointBorderColor: '#FFFFFF',
      pointBorderWidth: 1.5,
      cubicInterpolationMode: 'monotone',
      showLine: false, // 初始不显示线条，只显示点
    }]
  };

  // 图表配置
  const config = {
    type: 'line',
    data: data,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: {
          top: 2,
          right: 0,
          bottom: 2,
          left: 0
        }
      },
      plugins: {
        legend: {
          display: false
        },
        tooltip: {
          enabled: false // 禁用内置tooltip，使用自定义tooltip
        }
      },
      scales: {
        x: {
          display: false
        },
        y: {
          display: false,
          min: 0,
          max: 100, // 初始最大值
          grace: '10%'
        }
      },
      interaction: {
        mode: 'nearest',
        axis: 'x',
        intersect: false,
      },
      animation: {
        duration: 400,
        easing: 'easeOutCubic'
      },
      elements: {
        line: {
          borderJoinStyle: 'round',
          borderCapStyle: 'round',
        },
        point: {
          hitRadius: 10,
          hoverRadius: 5
        }
      }
    }
  };

  // 创建图表
  heartbeatChart = new Chart(ctx, config);

  // 重新定位速度提示到右上角
  repositionSpeedTooltip();

  // 添加自定义CSS以确保画布和容器高度一致
  const style = document.createElement('style');
  style.textContent = `
    #downloadHeartbeat {
      height: 24px !important;
      max-height: 24px !important;
      cursor: pointer; /* 添加指针样式表示可点击 */
    }
    .download-stats {
      position: relative;
    }
    #speedTooltip {
      background-color: rgba(15, 23, 42, 0.95) !important;
      border: 1px solid rgba(59, 130, 246, 0.3) !important;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2) !important;
      font-size: 0.75rem !important;
      z-index: 50 !important;
    }
    #downloadSpeed {
      font-weight: 600;
      letter-spacing: 0.5px;
    }
    .click-tooltip {
      position: absolute;
      background-color: rgba(15, 23, 42, 0.95);
      color: white;
      border: 1px solid rgba(59, 130, 246, 0.5);
      border-radius: 4px;
      padding: 4px 8px;
      font-size: 12px;
      font-weight: 600;
      pointer-events: none;
      white-space: nowrap;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
      z-index: 100;
      animation: fadeIn 0.2s ease-out;
    }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(5px); }
      to { opacity: 1; transform: translateY(0); }
    }
  `;
  document.head.appendChild(style);

  // 添加点击事件监听器
  canvas.addEventListener('click', handleChartClick);

  // 启动定时获取下载速度
  startSpeedMonitoring();
}

// 将速度提示重新定位到右上角
function repositionSpeedTooltip() {
  const tooltip = document.getElementById('speedTooltip');
  if (tooltip) {
    // 移除原来的定位类
    tooltip.classList.remove('top-full', 'left-1/2', 'transform', '-translate-x-1/2', 'mt-1');

    // 添加右上角定位类
    tooltip.classList.add('top-0', 'right-0', 'transform', 'translate-y-[-120%]', 'mr-0');

    // 修改其他样式使其更合适右上角显示
    tooltip.style.borderRadius = '4px';
    tooltip.style.padding = '3px 6px';
    tooltip.style.minWidth = '80px';
    tooltip.style.textAlign = 'center';
  }
}

// 处理图表点击事件
function handleChartClick(event) {
  const canvas = event.target;
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const canvasWidth = rect.width;

  // 根据点击位置计算数据索引
  const clickedIndex = Math.round((x / canvasWidth) * (speedHistory.length - 1));

  // 确保索引在有效范围内
  if (clickedIndex >= 0 && clickedIndex < speedHistory.length) {
    const clickedSpeed = speedHistory[clickedIndex];
    const formattedSpeed = formatBytes(clickedSpeed) + '/s';

    // 显示点击提示
    showClickTooltip(event.clientX, event.clientY, formattedSpeed, clickedSpeed > 0);

    // 高亮显示被点击的点
    highlightDataPoint(clickedIndex);
  }
}

// 显示点击提示
function showClickTooltip(x, y, text, isActive) {
  // 移除旧的提示（如果存在）
  if (clickTooltip) {
    document.body.removeChild(clickTooltip);
  }

  // 创建提示元素
  clickTooltip = document.createElement('div');
  clickTooltip.className = 'click-tooltip';
  clickTooltip.textContent = text;

  // 设置位置在鼠标右上方
  clickTooltip.style.left = (x + 10) + 'px';
  clickTooltip.style.top = (y - 30) + 'px';

  // 根据是否有下载设置颜色
  if (isActive) {
    clickTooltip.style.borderColor = 'rgba(59, 130, 246, 0.5)';
  } else {
    clickTooltip.style.borderColor = 'rgba(107, 114, 128, 0.5)';
    clickTooltip.style.color = 'rgba(255, 255, 255, 0.7)';
  }

  // 添加到文档
  document.body.appendChild(clickTooltip);

  // 2秒后自动移除提示
  setTimeout(() => {
    if (clickTooltip) {
      clickTooltip.style.opacity = '0';
      clickTooltip.style.transition = 'opacity 0.3s ease-out';

      setTimeout(() => {
        if (clickTooltip && clickTooltip.parentNode) {
          document.body.removeChild(clickTooltip);
          clickTooltip = null;
        }
      }, 300);
    }
  }, 2000);
}

// 高亮显示被点击的数据点
function highlightDataPoint(index) {
  // 创建临时点半径数组
  const pointRadiusArray = Array(speedHistory.length).fill(0);

  // 设置点击的点和最后一个点为可见
  pointRadiusArray[index] = 5; // 点击的点稍大
  if (index !== speedHistory.length - 1) {
    pointRadiusArray[speedHistory.length - 1] = 3; // 最后点保持可见
  }

  // 更新图表
  heartbeatChart.data.datasets[0].pointRadius = pointRadiusArray;

  // 设置点击点的特殊颜色
  const pointBackgroundColors = Array(speedHistory.length).fill('#3B82F6');
  pointBackgroundColors[index] = '#F59E0B'; // 黄色高亮点击的点
  heartbeatChart.data.datasets[0].pointBackgroundColor = pointBackgroundColors;

  heartbeatChart.update();

  // 1.5秒后恢复
  setTimeout(() => {
    const normalPointRadiusArray = Array(speedHistory.length).fill(0);
    normalPointRadiusArray[speedHistory.length - 1] = 3; // 恢复只显示最后一个点
    heartbeatChart.data.datasets[0].pointRadius = normalPointRadiusArray;
    heartbeatChart.data.datasets[0].pointBackgroundColor = '#3B82F6';
    heartbeatChart.update();
  }, 1500);
}

// 开始监控下载速度
function startSpeedMonitoring() {
  // 立即执行一次
  updateDownloadSpeed();

  // 每秒获取一次下载速度
  speedMonitorInterval = setInterval(updateDownloadSpeed, 1000);
}

// 更新下载速度
function updateDownloadSpeed() {
  if (speedRequestPending) return;
  speedRequestPending = true;
  const generation = configGeneration;
  requestAria2(aria2Config, 'aria2.getGlobalStat')
    .then(task => {
      if (generation !== configGeneration) return;
      const count = getPendingDownloadCount(task);
      if (Number.isSafeInteger(count) && count !== lastBadgeCount) {
        lastBadgeCount = count;
        sendTaskMessage('refreshBadge').catch(() => {
          if (generation === configGeneration) lastBadgeCount = undefined;
        });
      }
      // 获取下载速度 (字节/秒)
      const downloadSpeed = parseInt(task.downloadSpeed);

      // 添加新数据
      speedHistory.push(downloadSpeed);

      // 保持固定数量的数据点
      if (speedHistory.length > MAX_DATA_POINTS) {
        speedHistory.shift();
      }

      // 更新图表显示
      updateHeartbeatChart(downloadSpeed);
    }).catch(() => {
      if (generation !== configGeneration) return;

      // 错误时也添加数据点(0)以保持图表连续性
      if (speedHistory.length > 0) {
        speedHistory.push(0);
        if (speedHistory.length > MAX_DATA_POINTS) {
          speedHistory.shift();
        }
        updateHeartbeatChart(0, true);
      }
    }).finally(() => { speedRequestPending = false; });
}

// 更新图表函数
function updateHeartbeatChart(currentSpeed, isError = false) {
  // 检查是否应该切换到线图模式
  const shouldShowLine = speedHistory.length > 1;

  if (speedHistory.length > 0) {
    // 计算更贴近数据实际范围的Y轴
    const minSpeed = Math.min(...speedHistory);
    const maxSpeed = Math.max(...speedHistory) || 100; // 避免全0数据时没有高度
    const range = maxSpeed - minSpeed;

    // 设置Y轴范围
    heartbeatChart.options.scales.y = {
      display: false,
      min: Math.max(0, minSpeed - range * 0.1),
      max: maxSpeed + range * 0.2,
    };

    // 更新数据
    heartbeatChart.data.labels = Array(speedHistory.length).fill('');
    heartbeatChart.data.datasets[0].data = speedHistory;

    // 设置线条显示/隐藏状态
    heartbeatChart.data.datasets[0].showLine = shouldShowLine;

    // 根据状态设置颜色
    if (isError) {
      // 错误状态 - 使用红色
      heartbeatChart.data.datasets[0].borderColor = '#EF4444';
      heartbeatChart.data.datasets[0].pointBackgroundColor = '#EF4444';

      const ctx = document.getElementById('downloadHeartbeat').getContext('2d');
      const errorGradient = ctx.createLinearGradient(0, 0, 0, 24);
      errorGradient.addColorStop(0, 'rgba(239, 68, 68, 0.6)');
      errorGradient.addColorStop(0.6, 'rgba(239, 68, 68, 0.2)');
      errorGradient.addColorStop(1, 'rgba(239, 68, 68, 0.05)');
      heartbeatChart.data.datasets[0].backgroundColor = errorGradient;
    } else if (currentSpeed === 0) {
      // 无下载状态 - 使用灰色
      heartbeatChart.data.datasets[0].borderColor = '#6B7280';
      heartbeatChart.data.datasets[0].pointBackgroundColor = '#6B7280';

      const ctx = document.getElementById('downloadHeartbeat').getContext('2d');
      const grayGradient = ctx.createLinearGradient(0, 0, 0, 24);
      grayGradient.addColorStop(0, 'rgba(107, 114, 128, 0.5)');
      grayGradient.addColorStop(0.6, 'rgba(107, 114, 128, 0.2)');
      grayGradient.addColorStop(1, 'rgba(107, 114, 128, 0.05)');
      heartbeatChart.data.datasets[0].backgroundColor = grayGradient;
    } else {
      // 正常下载状态 - 使用蓝色
      heartbeatChart.data.datasets[0].borderColor = '#3B82F6';
      heartbeatChart.data.datasets[0].pointBackgroundColor = '#3B82F6';

      const ctx = document.getElementById('downloadHeartbeat').getContext('2d');
      const blueGradient = ctx.createLinearGradient(0, 0, 0, 24);
      blueGradient.addColorStop(0, 'rgba(59, 130, 246, 0.6)');
      blueGradient.addColorStop(0.6, 'rgba(59, 130, 246, 0.2)');
      blueGradient.addColorStop(1, 'rgba(59, 130, 246, 0.05)');
      heartbeatChart.data.datasets[0].backgroundColor = blueGradient;
    }

    // 设置点的显示
    if (speedHistory.length === 1) {
      // 只有一个点时，显示较大的点
      heartbeatChart.data.datasets[0].pointRadius = 4;
    } else {
      // 多个点时，只在末尾显示点
      const pointRadiusArray = Array(speedHistory.length).fill(0);
      pointRadiusArray[speedHistory.length - 1] = 3;
      heartbeatChart.data.datasets[0].pointRadius = pointRadiusArray;
    }

    // 应用更新
    heartbeatChart.update();
  }

  // 下载速度显示优化
  const speedElement = document.getElementById('downloadSpeed');

  if (isError) {
    speedElement.textContent = '连接错误';
    speedElement.className = 'text-red-500';
  } else {
    // 添加趋势指示器
    let trendIndicator = '';
    if (speedHistory.length >= 2) {
      const current = speedHistory[speedHistory.length - 1];
      const previous = speedHistory[speedHistory.length - 2];
      if (current > previous * 1.1) {
        trendIndicator = ' ↑'; // 上升
      } else if (current < previous * 0.9) {
        trendIndicator = ' ↓'; // 下降
      }
    }

    // 格式化速度，为0时特殊处理
    if (currentSpeed === 0) {
      speedElement.textContent = '待机中';
      speedElement.className = 'text-gray-400';
    } else {
      speedElement.textContent = formatBytes(currentSpeed) + '/s' + trendIndicator;
      speedElement.className = 'text-blue-500 font-bold';
    }
  }

  // 确保tooltip始终可见，无需hover
  const tooltip = document.getElementById('speedTooltip');
  if (tooltip) {
    tooltip.classList.remove('opacity-0', 'group-hover:opacity-100', 'pointer-events-none');
    tooltip.classList.add('opacity-100');
  }
}





// 设置所有事件监听器
function setupEventListeners() {
  // 添加任务按钮
  document.getElementById('addTaskBtn').addEventListener('click', () => {
    document.getElementById('addTaskModal').style.display = 'flex';
    document.getElementById('addTaskModal').classList.remove('hidden');
  });

  // 关闭模态框
  document.querySelector('.close-modal').addEventListener('click', () => {
    document.getElementById('addTaskModal').style.display = 'none';
  });

  document.querySelector('.cancel-btn').addEventListener('click', () => {
    document.getElementById('addTaskModal').style.display = 'none';
  });

  // 提交添加任务表单
  document.querySelector('.confirm-btn').addEventListener('click', addNewDownloadTask);

  // 切换到设置页面
  document.getElementById('settingsBtn').addEventListener('click', () => {
    document.getElementById('mainContent').classList.add('hidden');
    document.getElementById('settingsContent').classList.remove('hidden');
    clearTimeout(listRefreshTimer);
  });

  const showDownloadList = () => {
    document.getElementById('settingsContent').classList.add('hidden');
    document.getElementById('mainContent').classList.remove('hidden');
    scheduleDownloadRefresh();
  };
  document.getElementById('backToMain').addEventListener('click', showDownloadList);
  document.getElementById('setBackToMain').addEventListener('click', showDownloadList);

  // 清空任务按钮
  document.getElementById('clearTasksBtn').addEventListener('click', clearAllTasks);

  // 测试连接按钮
  document.getElementById('testConnection').addEventListener('click', testConnection);

  // 保存设置按钮
  document.getElementById('saveSettings').addEventListener('click', saveSettings);

  // 重置设置按钮
  document.getElementById('resetSettings').addEventListener('click', resetSettings);

  // 高级选项切换
  document.getElementById('advancedOptionsToggle').addEventListener('click', toggleAdvancedOptions);

  // 为下载列表添加委托事件处理
  document.getElementById('download-list').addEventListener('click', handleDownloadItemAction);

  // 添加鼠标悬停事件处理
  const heartbeatContainer = document.getElementById('downloadHeartbeat').parentNode;

  heartbeatContainer.addEventListener('mouseenter', function () {
    document.getElementById('speedTooltip').style.opacity = 1;
  });

  heartbeatContainer.addEventListener('mouseleave', function () {
    document.getElementById('speedTooltip').style.opacity = 0;
  });

  // 页面关闭前清除定时器
  window.addEventListener('beforeunload', function () {
    clearTimeout(listRefreshTimer);
    clearInterval(speedMonitorInterval);
  });
}

// 高级选项显示/隐藏切换
function toggleAdvancedOptions() {
  const content = document.getElementById('advancedOptionsContent');
  if (content.classList.contains('hidden')) {
    content.classList.remove('hidden');
  } else {
    content.classList.add('hidden');
  }
}

async function addNewDownloadTask() {
  const urlInput = document.getElementById('downloadUrl');
  const connectionInput = document.getElementById('connections');
  const priorityInput = document.getElementById('downloadPriority');
  const confirmButton = document.querySelector('.confirm-btn');
  const url = urlInput.value.trim();
  if (!url) {
    showErrorToast('请输入下载链接');
    return;
  }
  const connections = Number(connectionInput.value);
  if (!Number.isInteger(connections) || connections < 1 || connections > 16) {
    showErrorToast('连接数须为 1 至 16 的整数');
    return;
  }

  confirmButton.disabled = true;
  try {
    await sendTaskMessage('addDownload', {
      url,
      options: { maxConnectionPerServer: connections, priority: priorityInput.value }
    });
    document.getElementById('addTaskModal').style.display = 'none';
    urlInput.value = '';
    connectionInput.value = '5';
    priorityInput.value = '0';
    scheduleDownloadRefresh();
  } catch (error) {
    showErrorToast('添加失败：' + error.message);
  } finally {
    confirmButton.disabled = false;
  }
}

async function clearAllTasks() {
  const config = aria2Config;
  if (!config || !confirm('确定要停止所有下载并清空任务记录吗？')) return;
  const button = document.getElementById('clearTasksBtn');
  button.disabled = true;
  try {
    // 先收集整个等待队列，避免删除后分页偏移改变。
    const active = await requestAria2(config, 'aria2.tellActive', [['gid']]);
    const waiting = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      const page = await requestAria2(config, 'aria2.tellWaiting', [offset, pageSize, ['gid']]);
      waiting.push(...page);
      if (page.length < pageSize) break;
    }

    const tasks = [...new Set([...waiting, ...active].map(task => task.gid))];
    let failures = 0;
    for (const gid of tasks) {
      try {
        await stopAria2Task(config, gid);
      } catch {
        failures++;
      }
    }
    await requestAria2(config, 'aria2.purgeDownloadResult');
    if (failures) showErrorToast('还有 ' + failures + ' 个任务无法停止');
  } catch (error) {
    showErrorToast('清空失败：' + error.message);
  } finally {
    button.disabled = false;
    scheduleDownloadRefresh();
  }
}

const downloadStatus = {
  active: { label: '下载中', progress: 'bg-blue-600', badge: 'bg-blue-100 text-blue-700 border-blue-200', highlight: '#e6f7ff' },
  waiting: { label: '等待中', progress: 'bg-gray-600', badge: 'bg-gray-100 text-gray-700 border-gray-200', highlight: '#f9f0ff' },
  paused: { label: '已暂停', progress: 'bg-amber-400', badge: 'bg-amber-100 text-amber-700 border-amber-200', highlight: '#fff7e6' },
  complete: { label: '已完成', badge: 'bg-emerald-100 text-emerald-700 border-emerald-200', highlight: '#e6ffed' },
  error: { label: '错误', badge: 'bg-red-100 text-red-700 border-red-200', highlight: '#fff1f0' },
  removed: { label: '已移除' }
};

function updateDownloadList(tasks) {
  const container = document.getElementById('download-list');
  const template = document.getElementById('download-item-template');
  const seen = new Set();

  for (const task of tasks) {
    const gid = task.gid;
    if (seen.has(gid)) continue;
    seen.add(gid);

    let row = downloadRows.get(gid);
    if (!row) {
      const element = template.content.firstElementChild.cloneNode(true);
      element.dataset.gid = gid;
      row = {
        element,
        fields: element.querySelectorAll('[data-field]'),
        statusSections: element.querySelectorAll('[data-show-on]'),
        badges: element.querySelectorAll('.status-badge'),
        progressBar: element.querySelector('.progress-bar')
      };
      downloadRows.set(gid, row);
      container.append(element);
    }
    updateDownloadRow(row, task);
  }

  for (const [gid, row] of downloadRows) {
    if (seen.has(gid)) continue;
    row.element.remove();
    downloadRows.delete(gid);
  }
  document.getElementById('emptyDownloadList').hidden = downloadRows.size > 0;
}

function updateDownloadRow(row, task) {
  const item = convertTaskToDownloadItem(task);
  for (const field of row.fields) {
    const value = item[field.dataset.field];
    if (field.textContent !== value) field.textContent = value;
  }

  const width = item.progress + '%';
  if (row.progressBar.style.width !== width) row.progressBar.style.width = width;

  const previous = row.element.dataset.status;
  if (previous === task.status) return;
  row.element.dataset.status = task.status;
  for (const section of row.statusSections) {
    section.hidden = !section.dataset.showOn.split(',').includes(task.status);
  }

  const style = downloadStatus[task.status] || {};
  row.progressBar.className = 'h-full rounded-full progress-bar ' + (style.progress || '');
  for (const badge of row.badges) {
    badge.className = 'status-badge px-2 py-0.5 rounded-full border ' + (style.badge || '');
  }
  if (previous) {
    row.element.animate([{ backgroundColor: style.highlight || '#f0f9ff' }, { backgroundColor: 'white' }], 800);
  }
}

async function handleDownloadItemAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled || !aria2Config) return;

  const item = button.closest('[data-gid]');
  const { gid } = item.dataset;
  const { action } = button.dataset;
  const config = aria2Config;
  const overlay = document.createElement('div');
  overlay.className = 'absolute inset-0 bg-black/10 flex items-center justify-center rounded-lg z-10';
  overlay.setAttribute('role', 'status');
  overlay.textContent = '处理中…';
  const originalPosition = item.style.position;
  item.style.position = 'relative';
  item.appendChild(overlay);
  const buttons = item.querySelectorAll('button');
  buttons.forEach(button => { button.disabled = true; });

  try {
    switch (action) {
      case 'pause':
        await requestAria2(config, 'aria2.pause', [gid]);
        break;
      case 'resume':
        await requestAria2(config, 'aria2.unpause', [gid]);
        break;
      case 'remove':
        await removeDownload(config, gid);
        break;
      case 'open':
        await sendTaskMessage('openFolder', { gid });
        break;
      case 'retry':
        await sendTaskMessage('retryDownload', { gid });
        break;
    }
  } catch (error) {
    showErrorToast('操作失败：' + error.message);
  } finally {
    overlay.remove();
    item.style.position = originalPosition;
    buttons.forEach(button => { button.disabled = false; });
    scheduleDownloadRefresh();
  }
}

// 显示错误提示
function showErrorToast(message) {
  const toast = document.createElement('div');
  toast.className = 'fixed bottom-4 left-4 bg-red-100 text-red-700 px-4 py-2 rounded-lg shadow-md z-50';
  toast.textContent = message;
  document.body.appendChild(toast);

  // 3秒后自动淡出
  setTimeout(() => {
    toast.style.transition = 'opacity 0.5s ease';
    toast.style.opacity = '0';
    setTimeout(() => {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 500);
  }, 3000);
}

function scheduleDownloadRefresh(delay = 0) {
  clearTimeout(listRefreshTimer);
  if (listRefreshing || !aria2Config || document.getElementById('mainContent').classList.contains('hidden')) return;
  listRefreshTimer = setTimeout(refreshDownloads, delay);
}

async function refreshDownloads() {
  listRefreshing = true;
  const generation = configGeneration;
  const status = document.getElementById('downloadListStatus');
  const empty = document.getElementById('emptyDownloadList');
  if (!downloadRows.size && empty.hidden && !status.textContent) status.textContent = '加载中…';

  try {
    const tasks = await getAllAria2Tasks(aria2Config);
    if (generation !== configGeneration) return;
    status.textContent = '';
    updateConnectionIndicator(true);
    updateDownloadList(tasks);
  } catch {
    if (generation !== configGeneration) return;
    empty.hidden = true;
    status.textContent = '无法获取下载任务，正在重试';
    updateConnectionIndicator(false);
  } finally {
    listRefreshing = false;
    scheduleDownloadRefresh(generation === configGeneration ? 1000 : 0);
  }
}

async function sendTaskMessage(action, payload) {
  const response = await chrome.runtime.sendMessage({ action, ...payload });
  if (!response?.success) throw new Error(response?.error || '后台未返回操作结果');
  return response.result;
}

function applySettings(config) {
  const connectionChanged = aria2Config?.rpcUrl !== config.rpcUrl || aria2Config?.secret !== config.secret;
  aria2Config = config;
  if (connectionChanged) {
    ++configGeneration;
    downloadRows.clear();
    document.getElementById('download-list').replaceChildren();
    document.getElementById('emptyDownloadList').hidden = true;
    document.getElementById('downloadListStatus').textContent = '';
    speedHistory = [0];
    lastBadgeCount = undefined;
    scheduleDownloadRefresh();
  }
}

function fillSettingsForm(config) {
  document.getElementById('aria2url').value = config.rpcUrl;
  document.getElementById('aria2secret').value = config.secret;
  document.getElementById('aria2enabled').checked = config.enabled;
  document.getElementById('aria2fileSize').value = config.fileSize;
}

function readSettingsForm() {
  const value = document.getElementById('aria2url').value.trim();
  return {
    rpcUrl: parseAria2Url(value).href,
    secret: document.getElementById('aria2secret').value,
    enabled: document.getElementById('aria2enabled').checked,
    fileSize: document.getElementById('aria2fileSize').valueAsNumber
  };
}

async function saveSettings() {
  const button = document.getElementById('saveSettings');
  button.disabled = true;
  try {
    const config = readSettingsForm();
    if (!Number.isSafeInteger(config.fileSize) || config.fileSize < 0) {
      throw new Error('文件大小须为非负整数');
    }
    await writeAria2Config(config);
    applySettings(config);
    showStatusMessage('设置已保存', 'success');
  } catch (error) {
    showStatusMessage('保存失败：' + error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

function showStatusMessage(message, type) {
  const status = document.getElementById('connectionStatus');
  status.style.display = 'block';
  status.textContent = message;
  status.className = 'connection-status ' + type;
}

function resetSettings() {
  fillSettingsForm(defaultAria2Config);
  document.getElementById('connectionStatus').style.display = 'none';
}

async function testConnection() {
  const button = document.getElementById('testConnection');
  button.disabled = true;
  showStatusMessage('正在测试连接…', '');
  try {
    const version = await requestAria2(readSettingsForm(), 'aria2.getVersion');
    if (!version?.version) throw new Error('无效的响应数据');
    showStatusMessage('连接成功。Aria2 版本 ' + version.version, 'success');
  } catch (error) {
    showStatusMessage('连接失败：' + error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

function updateConnectionIndicator(connected) {
  const indicator = document.getElementById('connectionIndicator');
  const label = connected ? '已连接' : '连接失败';
  if (indicator.textContent === label) return;
  const dot = document.createElement('span');
  dot.className = 'w-2 h-2 rounded-full ' + (connected ? 'bg-emerald-500 animate-pulse' : 'bg-red-500');
  indicator.className = 'px-3 py-1 rounded-full text-xs font-medium border flex items-center gap-1.5 ' +
    (connected ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : 'bg-red-100 text-red-700 border-red-200');
  indicator.replaceChildren(dot, label);
}

async function getAllAria2Tasks(config) {
  const keys = ['gid', 'status', 'files', 'totalLength', 'completedLength', 'downloadSpeed', 'errorCode', 'errorMessage'];
  const methods = [
    { methodName: 'aria2.tellActive', params: withAria2Token(config, [keys]) },
    { methodName: 'aria2.tellWaiting', params: withAria2Token(config, [0, 1000, keys]) },
    { methodName: 'aria2.tellStopped', params: withAria2Token(config, [0, 1000, keys]) }
  ];
  const results = await requestAria2(config, 'system.multicall', [methods]);
  if (!Array.isArray(results) || results.length !== methods.length ||
      results.some(result => !Array.isArray(result) || !Array.isArray(result[0]))) {
    throw new Error('Aria2 未返回完整的任务列表');
  }
  return results.flatMap(([tasks]) => tasks);
}

// 将Aria2任务数据转换为前端显示格式
function convertTaskToDownloadItem(task) {
  // 提取文件名
  let filename = '未知文件';
  let url = '';

  if (task.files && task.files.length > 0) {
    if (task.files[0].path) {
      const path = task.files[0].path;
      const parts = path.split(/[\\/]/);
      filename = parts[parts.length - 1];
    }

    if (task.files[0].uris && task.files[0].uris.length > 0) {
      url = task.files[0].uris[0].uri;
      if (!filename || filename === '未知文件') {
        const urlParts = url.split('/');
        filename = urlParts[urlParts.length - 1] || '未知文件';
      }
    }
  }

  // 计算进度
  let progress = 0;
  let downloaded = '0 B';
  let total = '未知';
  let speed = '0 B';
  if (task.completedLength && task.totalLength) {
    const completedLength = parseInt(task.completedLength);
    const totalLength = parseInt(task.totalLength);

    if (totalLength > 0) {
      progress = Math.round((completedLength / totalLength) * 100);
    }

    downloaded = formatBytes(completedLength);
    total = formatBytes(totalLength);
  }

  if (task.downloadSpeed) {
    speed = formatBytes(parseInt(task.downloadSpeed));
  }

  // 错误信息
  let errorMessage = '';
  if (task.errorCode && task.errorCode !== '0') {
    errorMessage = `错误代码: ${task.errorCode}`;
    if (task.errorMessage) {
      errorMessage += ` - ${task.errorMessage}`;
    }
  }

  return {
    filename,
    url,
    progress,
    progressText: downloaded + ' / ' + total + ' (' + progress + '%)',
    speed: speed + '/s',
    statusText: downloadStatus[task.status]?.label || '未知',
    errorMessage: errorMessage.slice(0, 40),
    filesize: total
  };
}

// 格式化字节数为可读大小
function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes === 0) return '0 B';

  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

async function removeDownload(config, gid) {
  const task = await requestAria2(config, 'aria2.tellStatus', [gid]);
  if (['active', 'waiting', 'paused'].includes(task.status)) {
    await stopAria2Task(config, gid);
  }
  await requestAria2(config, 'aria2.removeDownloadResult', [gid]);
}
