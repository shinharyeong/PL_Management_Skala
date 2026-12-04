<template>
  <div class="login-artwork" aria-hidden="true">
    <svg viewBox="0 0 260 164" fill="none">
      <ellipse cx="130" cy="151" rx="72" ry="5" fill="#e3ede7"/>
      <path d="M61 124h-9m6-5v10M206 48h-8m4-4v8" stroke="#a5c8b3" stroke-width="2" stroke-linecap="round"/>
      <rect x="88" y="12" width="95" height="136" rx="16" fill="#d3e6dc" stroke="#a0bbaf" stroke-width="1.5"/>
      <rect x="81" y="8" width="95" height="136" rx="16" fill="#FCFDF9" stroke="#abc5b8" stroke-width="1.5"/>
      <path d="M82 61h93" stroke="#c6d9cf" stroke-width="1.5"/>
      <rect x="91" y="30" width="5" height="18" rx="2.5" fill="#457964"/>
      <rect x="91" y="75" width="5" height="30" rx="2.5" fill="#457964"/>
      <rect x="119" y="20" width="35" height="22" rx="5" fill="#e5f2ea"/>
      <path d="M131 28h11m-11 5h8" stroke="#689780" stroke-width="2" stroke-linecap="round"/>
      <g class="login-sheet">
        <rect x="139" y="72" width="66" height="76" rx="7" fill="#e9f5ee" stroke="#83ae9a" stroke-width="1.5"/>
        <path d="M145 73h53a6 6 0 0 1 6 6v12h-64V79a6 6 0 0 1 5-6Z" fill="#0e8448"/>
        <path d="M149 82h19" stroke="#daede5" stroke-width="2" stroke-linecap="round"/>
        <path d="M150 101h44v35h-44zM150 112h44M150 124h44M164 101v35M179 101v35" stroke="#b1cebf"/>
        <rect x="165" y="113" width="13" height="10" rx="1" fill="#9ccfb1"/>
        <rect x="131" y="92" width="25" height="30" rx="5" fill="#0e8448"/>
        <path d="m138 101 11 12m0-12-11 12" stroke="white" stroke-width="2.2" stroke-linecap="round"/>
      </g>
      <g class="login-check"><circle cx="191" cy="57" r="13" fill="#c6e8d4" stroke="#92c3a8"/><path d="m185 57 4 4 8-9" stroke="#0e8448" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>
    </svg>
  </div>
</template>
<style scoped>
.login-artwork{width:208px;height:132px;margin:0 auto 4px;pointer-events:none}
.login-artwork svg{display:block;width:100%;height:100%}
.login-sheet{transform-origin:170px 110px;animation:login-sheet-float 6s ease-in-out infinite}
.login-check{animation:login-check-float 6s ease-in-out infinite .6s}
@keyframes login-sheet-float{0%,100%{transform:translateY(0) rotate(-3deg)}50%{transform:translateY(-5px) rotate(1deg)}}
@keyframes login-check-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@media(prefers-reduced-motion:reduce){.login-sheet,.login-check{animation:none}}
</style>
