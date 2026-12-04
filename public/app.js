const healthBadge = document.getElementById('healthBadge');
const uploadForm = document.getElementById('uploadForm');
const fileInput = document.getElementById('fileInput');
const operationSelect = document.getElementById('operationSelect');
const thumbnailOptions = document.getElementById('thumbnailOptions');
const convertOptions = document.getElementById('convertOptions');
const submitBtn = document.getElementById('submitBtn');
const formMessage = document.getElementById('formMessage');
const statusFilter = document.getElementById('statusFilter');
const refreshBtn = document.getElementById('refreshBtn');
const jobsTableBody = document.getElementById('jobsTableBody');
const jobDetailCard = document.getElementById('jobDetailCard');
const jobDetailContent = document.getElementById('jobDetailContent');
const closeDetailBtn = document.getElementById('closeDetailBtn');

function formatBytes(bytes) {
  if (bytes == null) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(iso) {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('vi-VN');
}

function showMessage(text, isError = false) {
  formMessage.textContent = text;
  formMessage.className = `message ${isError ? 'err' : 'ok'}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function syncOptionPanels() {
  const op = operationSelect.value;
  thumbnailOptions.classList.toggle('hidden', op !== 'thumbnail');
  convertOptions.classList.toggle('hidden', op !== 'convert');
}

operationSelect.addEventListener('change', syncOptionPanels);
syncOptionPanels();

async function checkHealth() {
  try {
    const res = await fetch('/health');
    if (!res.ok) throw new Error('API lỗi');
    healthBadge.textContent = 'API Online';
    healthBadge.className = 'pill ok';
  } catch {
    healthBadge.textContent = 'API Offline';
    healthBadge.className = 'pill err';
  }
}

async function fetchJobs() {
  try {
    const status = statusFilter.value;
    const url = status ? `/jobs?status=${encodeURIComponent(status)}` : '/jobs';
    const res = await fetch(url);
    const data = await res.json();
    renderJobs(data.jobs || []);
  } catch (err) {
    console.error('Failed to load jobs:', err);
  }
}

function renderJobs(jobs) {
  if (!jobs.length) {
    jobsTableBody.innerHTML = '<tr><td colspan="5" class="empty">Chưa có job nào.</td></tr>';
    return;
  }

  jobsTableBody.innerHTML = jobs
    .map((job) => {
      const fileName = escapeHtml(job.file?.originalName || job.fileId);
      const fileSize = formatBytes(job.file?.sizeBytes);
      const badge = `<span class="badge badge-${escapeHtml(job.status)}">${escapeHtml(job.status)}</span>`;

      let actionHtml = `<button class="btn-secondary" data-inspect="${escapeHtml(job.id)}">Chi tiết</button>`;
      if (job.status === 'Completed' && job.result) {
        actionHtml += ` <a class="btn-link" href="${escapeHtml(job.result.downloadUrl)}">Tải kết quả (${formatBytes(job.result.sizeBytes)})</a>`;
      } else if (job.status === 'Failed' && job.errorMessage) {
        actionHtml += ` <span class="meta-sub" title="${escapeHtml(job.errorMessage)}">Lỗi</span>`;
      }

      return `
        <tr>
          <td>
            <div><strong>${fileName}</strong></div>
            <div class="meta-sub">${fileSize} &middot; ${escapeHtml(job.id.slice(0, 8))}...</div>
          </td>
          <td><code>${escapeHtml(job.operation)}</code></td>
          <td>${badge}</td>
          <td class="meta-sub">${formatTime(job.createdAt)}</td>
          <td><div class="actions">${actionHtml}</div></td>
        </tr>
      `;
    })
    .join('');

  jobsTableBody.querySelectorAll('[data-inspect]').forEach((btn) => {
    btn.addEventListener('click', () => inspectJob(btn.dataset.inspect));
  });
}

async function inspectJob(jobId) {
  try {
    const res = await fetch(`/jobs/${encodeURIComponent(jobId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Không tải được chi tiết job');
    const job = data.job;

    const isImageResult = job.result?.mimeType?.startsWith('image/');
    const previewHtml =
      job.status === 'Completed' && job.result
        ? `
          <div class="preview-box">
            ${isImageResult ? `<img src="${escapeHtml(job.result.previewUrl)}" alt="Result preview" />` : '<div class="meta-sub">Tệp kết quả sẵn sàng tải xuống</div>'}
            <div class="meta-sub">${escapeHtml(job.result.filename)} (${formatBytes(job.result.sizeBytes)})</div>
            <a class="btn-link" href="${escapeHtml(job.result.downloadUrl)}">Tải xuống kết quả</a>
          </div>
        `
        : `<div class="preview-box"><div class="meta-sub">Trạng thái hiện tại: <strong>${escapeHtml(job.status)}</strong></div></div>`;

    jobDetailContent.innerHTML = `
      <div class="detail-grid">
        <pre>${escapeHtml(JSON.stringify(job, null, 2))}</pre>
        ${previewHtml}
      </div>
    `;
    jobDetailCard.classList.remove('hidden');
  } catch (err) {
    alert(err.message);
  }
}

closeDetailBtn.addEventListener('click', () => {
  jobDetailCard.classList.add('hidden');
});

uploadForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = fileInput.files[0];
  if (!file) return;

  submitBtn.disabled = true;
  formMessage.classList.add('hidden');

  try {
    // 1. POST /files
    const formData = new FormData();
    formData.append('file', file);
    const uploadRes = await fetch('/files', { method: 'POST', body: formData });
    const uploadData = await uploadRes.json();
    if (!uploadRes.ok) {
      throw new Error(uploadData.error || 'Upload tệp thất bại');
    }

    // 2. POST /jobs
    const operation = operationSelect.value;
    const options = {};
    if (operation === 'thumbnail') {
      options.width = Number(document.getElementById('thumbWidth').value) || 300;
      options.height = Number(document.getElementById('thumbHeight').value) || 300;
      options.fit = document.getElementById('thumbFit').value;
    } else if (operation === 'convert') {
      options.targetFormat = document.getElementById('targetFormat').value;
      options.quality = Number(document.getElementById('convertQuality').value) || 85;
    }

    const jobRes = await fetch('/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileId: uploadData.file.id,
        operation,
        options,
      }),
    });
    const jobData = await jobRes.json();
    if (!jobRes.ok) {
      throw new Error(jobData.error || 'Tạo job thất bại');
    }

    showMessage(`Đã tạo job ${jobData.job.id} (${jobData.job.status}) và đẩy vào RabbitMQ.`);
    uploadForm.reset();
    syncOptionPanels();
    await fetchJobs();
  } catch (err) {
    showMessage(err.message, true);
  } finally {
    submitBtn.disabled = false;
  }
});

statusFilter.addEventListener('change', fetchJobs);
refreshBtn.addEventListener('click', fetchJobs);

checkHealth();
fetchJobs();
setInterval(fetchJobs, 2500);
