/* Loads the data, then the shared script. data.local.js (real names, gitignored) wins when it exists; otherwise
   data.sample.js (invented names). A missing data.local.js logs one "file not found" line in the console: expected.
   Add ?sample to any page's address to use the sample file even when data.local.js exists. */
(function () {
  var sample = /[?&]sample\b/.test(location.search);
  document.write(
    (sample ? '' : '<script src="data.local.js"><\/script>') +
    '<script>window.PLAN_SOURCE = window.PLAN_DATA ? "local" : "sample";' +
    'window.PLAN_DATA || document.write(\'<script src="data.sample.js"><\\/script>\');<\/script>' +
    '<script src="shared.js"><\/script>'
  );
})();
