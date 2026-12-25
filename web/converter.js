(function (global) {
  'use strict';

  function initConverter() {
    var fileInput = document.getElementById('conv-file-input');
    var formatSelect = document.getElementById('conv-format-select');
    var qualityRange = document.getElementById('conv-quality-range');
    var qualityVal = document.getElementById('conv-quality-val');
    var runBtn = document.getElementById('conv-run-btn');
    var downloadLink = document.getElementById('conv-download-link');
    var statusBar = document.getElementById('conv-status');
    var previewWrap = document.getElementById('conv-preview-wrap');
    var previewImg = document.getElementById('conv-preview-img');

    if (!fileInput || !runBtn) return;

    var currentFile = null;
    var lastObjectUrl = null;

    function revokeLast() {
      if (lastObjectUrl) {
        URL.revokeObjectURL(lastObjectUrl);
        lastObjectUrl = null;
      }
    }

    function setStatus(message, kind) {
      statusBar.hidden = false;
      statusBar.textContent = message;
      statusBar.className = 'status-bar' + (kind ? ' is-' + kind : '');
    }

    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0];
      currentFile = file || null;
      runBtn.disabled = !currentFile;
      downloadLink.hidden = true;
      previewWrap.hidden = true;
      revokeLast();
      if (currentFile) {
        setStatus('Ready: ' + currentFile.name + ' (' + formatBytes(currentFile.size) + ')', '');
      } else {
        statusBar.hidden = true;
      }
    });

    qualityRange.addEventListener('input', function () {
      qualityVal.textContent = qualityRange.value + '%';
    });

    formatSelect.addEventListener('change', function () {
      var isPng = formatSelect.value === 'image/png';
      qualityRange.disabled = isPng;
      qualityVal.textContent = isPng ? 'Lossless' : qualityRange.value + '%';
    });

    runBtn.addEventListener('click', function () {
      if (!currentFile) return;
      runBtn.disabled = true;
      downloadLink.hidden = true;

      var reader = new FileReader();
      reader.onerror = function () {
        setStatus('Could not read the selected file.', 'err');
        runBtn.disabled = false;
      };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () {
          setStatus('Could not decode the selected image.', 'err');
          runBtn.disabled = false;
        };
        img.onload = function () {
          var canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          var ctx = canvas.getContext('2d');
          var mime = formatSelect.value;
          if (mime === 'image/jpeg') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          ctx.drawImage(img, 0, 0);

          var quality = mime === 'image/png' ? undefined : Number(qualityRange.value) / 100;
          canvas.toBlob(function (blob) {
            runBtn.disabled = false;
            if (!blob) {
              setStatus('Conversion failed in this browser for ' + mime + '.', 'err');
              return;
            }
            revokeLast();
            lastObjectUrl = URL.createObjectURL(blob);
            var ext = mime === 'image/webp' ? 'webp' : (mime === 'image/png' ? 'png' : 'jpg');
            var baseName = currentFile.name.replace(/\.[^.]+$/, '');
            var outName = baseName + '.' + ext;

            previewImg.src = lastObjectUrl;
            previewWrap.hidden = false;

            downloadLink.href = lastObjectUrl;
            downloadLink.setAttribute('download', outName);
            downloadLink.textContent = 'Download ' + outName + ' (' + formatBytes(blob.size) + ')';
            downloadLink.hidden = false;

            var delta = currentFile.size > 0
              ? Math.round(((blob.size - currentFile.size) / currentFile.size) * 100)
              : 0;
            var deltaText = delta <= 0 ? Math.abs(delta) + '% smaller' : delta + '% larger';
            setStatus(
              'Converted ' + img.naturalWidth + ' x ' + img.naturalHeight + ' to ' +
              formatBytes(blob.size) + ' (' + deltaText + ').',
              'ok'
            );
          }, mime, quality);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(currentFile);
    });
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  global.ErmazConverter = { initConverter: initConverter };
})(window);
