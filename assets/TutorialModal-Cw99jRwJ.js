import{T as k,j as e,r as c,U as g}from"./index-BO_dRnwS.js";import{u as w}from"./dialogFocus-DQT6AQwt.js";function u(s){const o=Object.values(k).find(r=>r.kind===s);return o?`${o.name} (Tier ${o.tier})`:""}const b=[{id:"racks",title:"Types of Racks",illustration:"racks",body:`Your datacenter is built from racks. There are four kinds, each optimized for different workloads:

• Compute — high vCPU for general-purpose workloads. Example: ${u("compute")}.
• Memory — massive RAM for in-memory databases and caching. Example: ${u("memory")}.
• Storage — huge disk capacity for archives and databases. Example: ${u("storage")}.
• GPU — specialized FLOPS for AI/ML and rendering. Example: ${u("gpu")}.

To build, pick a rack in the build bar (hover or focus an icon to see its specs), then click empty slots one after another: it stays selected until you press Esc, right-click the floor, or click the icon again. A dimmed icon cannot be built right now, and says why.

Racks come in tiers 0–3. Tier 0 is starter hardware for cheap early expansion, while higher tiers deliver more capacity at the cost of more power, heat, and upkeep. Tier-3 racks require liquid cooling, so they can only be placed in datacenters that support it.`},{id:"contracts",title:"Contracts",illustration:"contract",body:`Contracts are how you turn capacity into cash. They appear in the Market with specific requirements (vCPU, RAM, storage, GPU).

• Accepting a contract makes it Active and reserves its demand against your aggregate capacity.
• Each active contract pays monthly revenue for the duration of its term.
• If you fail to meet the requirements, the contract becomes Breached and you pay a penalty.
• Completed contracts expire cleanly; cancelled ones end early with no further revenue.

Watch the market closely — offers expire if you ignore them too long.`},{id:"resources",title:"Datacenter Resources",illustration:"resources",body:`Every rack you place consumes four finite datacenter resources:

• Power — every rack draws kW; total draw must stay under the facility's power capacity.
• Cooling — racks generate BTU/hr; air-cooled datacenters cannot host Tier-3 racks.
• Bandwidth — network throughput is shared across all racks in the facility.
• Floor Space — the grid has fixed rows and positions per row; each rack occupies one slot.

If any constraint is exceeded, you won't be able to place the rack. Plan your layout before you buy.`},{id:"money",title:"Making Money",illustration:"money",body:`The core loop is simple, but the margins are tight:

1. Buy racks — this is capex, a one-time cost.
2. Accept contracts that your aggregate capacity can satisfy.
3. Receive monthly revenue while the contract is active.
4. Pay monthly opex — power, cooling, staff, and maintenance.
5. Profit = revenue − opex. Breaches cost penalties.

Time advances in days and months. Each in-game **month** earns revenue and pays opex. A new game starts **paused**, so take your time setting up: when you are ready, press ▶ in the top bar to start the clock. Simulation speeds run from 1× (1 month per 10 s) to 3× (1 month per 2.5 s), and ⏸ stops time again.

Unused capacity earns nothing, so efficiency matters. Match your rack investments to the contracts you can win.`},{id:"maintenance",title:"Aging & Maintenance",illustration:"maintenance",body:`Servers wear out as they age. Older racks are more likely to fail and spend time repairing, which means they stop contributing full usable capacity until the work is done.

If a rack is no longer worth keeping, you can decommission it from the floor view to free the slot for a replacement. You can also add more maintenance staffing in a datacenter to repair racks faster.

That extra staffing speeds recovery, but it still increases monthly wage costs — so balance resilience against overhead.`}],v="_backdrop_xwmso_3",B="_fadeIn_xwmso_1",T="_panel_xwmso_27",j="_slideUp_xwmso_1",C="_header_xwmso_48",N="_headerLeft_xwmso_57",E="_title_xwmso_63",A="_stepCounter_xwmso_72",S="_closeBtn_xwmso_78",L="_content_xwmso_102",I="_stepTitle_xwmso_112",M="_stepBody_xwmso_122",R="_illustration_xwmso_130",P="_progressBar_xwmso_150",U="_progressFill_xwmso_156",F="_footer_xwmso_165",O="_footerBtns_xwmso_177",$="_backBtn_xwmso_183",q="_nextBtn_xwmso_203",G="_skipBtn_xwmso_222",t={backdrop:v,fadeIn:B,panel:T,slideUp:j,header:C,headerLeft:N,title:E,stepCounter:A,closeBtn:S,content:L,stepTitle:I,stepBody:M,illustration:R,"illustration-racks":"_illustration-racks_xwmso_142","illustration-contract":"_illustration-contract_xwmso_143","illustration-resources":"_illustration-resources_xwmso_144","illustration-money":"_illustration-money_xwmso_145","illustration-maintenance":"_illustration-maintenance_xwmso_146",progressBar:P,progressFill:U,footer:F,footerBtns:O,backBtn:$,nextBtn:q,skipBtn:G},W={racks:"🖥",contract:"📋",resources:"⚡",money:"💰",maintenance:"🛠️"};function Y({step:s,stepNumber:o,totalSteps:r}){const n=s.illustration?t[`illustration-${s.illustration}`]:void 0,d=[t.illustration,n].filter(Boolean).join(" ");return e.jsxs("div",{children:[e.jsx("h3",{className:t.stepTitle,children:s.title}),e.jsx("p",{className:t.stepBody,children:s.body}),s.illustration&&e.jsx("div",{className:d,"aria-hidden":"true",children:W[s.illustration]??"❓"}),e.jsx("div",{className:t.progressBar,"aria-hidden":"true",children:e.jsx("div",{className:t.progressFill,style:{width:`${o/r*100}%`}})}),e.jsxs("span",{className:"sr-only",children:["Step ",o," of ",r]})]})}function K({onClose:s,initialStep:o=0,steps:r=b}){const[n,d]=c.useState(o),h=c.useRef(null);w(h);const l=r.length,p=r[Math.min(n,l-1)],y=n===0,m=n===l-1,i=c.useCallback(()=>{g(),s()},[s]),f=c.useCallback(()=>{m?i():d(a=>a+1)},[m,i]),_=c.useCallback(()=>{d(a=>Math.max(0,a-1))},[]);return c.useEffect(()=>{const a=x=>{x.key==="Escape"&&i()};return window.addEventListener("keydown",a),()=>window.removeEventListener("keydown",a)},[i]),e.jsx("div",{className:t.backdrop,onClick:a=>{a.target===a.currentTarget&&i()},role:"presentation",children:e.jsxs("div",{className:t.panel,role:"dialog","aria-modal":"true","aria-labelledby":"tutorial-title",children:[e.jsxs("div",{className:t.header,children:[e.jsxs("div",{className:t.headerLeft,children:[e.jsx("h2",{id:"tutorial-title",className:t.title,children:"HOW TO PLAY"}),e.jsxs("span",{className:t.stepCounter,children:[n+1," / ",l]})]}),e.jsx("button",{ref:h,className:t.closeBtn,onClick:i,"aria-label":"Close tutorial",children:"✕"})]}),e.jsx("div",{className:t.progressBar,"aria-hidden":"true",children:e.jsx("div",{className:t.progressFill,style:{width:`${(n+1)/l*100}%`}})}),e.jsx("div",{className:t.content,children:e.jsx(Y,{step:p,stepNumber:n+1,totalSteps:l})}),e.jsxs("div",{className:t.footer,children:[e.jsx("button",{className:t.skipBtn,onClick:i,children:"Skip Tutorial"}),e.jsxs("div",{className:t.footerBtns,children:[e.jsx("button",{className:t.backBtn,onClick:_,disabled:y,children:"Back"}),e.jsx("button",{className:t.nextBtn,onClick:f,children:m?"Finish":"Next"})]})]})]})})}export{K as TutorialModal};
