/* Connected degree planning and advisor review. Uses the shared Syllo store. */
(() => {
  'use strict';
  let initialized = false;
  let activeGroup = 'major';
  let pickerSlot = null;
  let pickerQuery = '';
  let pickerReturnFocus = null;
  let reviewDraft = '';
  let reviewCourse = '';
  let courseSearchQuery='',courseSearchOpen=false,courseSearchTerm='';
  let searchTags=new Set(),profileOpen=false,inspectorOpen=false;
  // Live next-semester facts stay in memory, outside the sample curriculum and browser-persisted demo store.
  let semesterPlan={term:'',name:'',courses:[]};
  const liveMode=()=>document.documentElement.dataset.sylloMode==='api';
  // 'focus' shows the semesters around today, 'full' the whole plan. Only what is drawn differs: both read and change the same plan.
  let view='focus',enterView=false;
  let timelineNotice='',timelinePending=null;
  function liveTermId(){const match=semesterPlan.term.match(/^(\d{4})-(SPRING|SUMMER|FALL)$/);return match?`${match[2].toLowerCase()}-${match[1]}`:api().nextTerm;}
  // Multi-select: course ids picked with Shift+click or a marquee box. Never stored in the plan.
  const selected=new Set();
  let marquee=null;
  const api = () => window.Syllo;
  const L = () => window.SylloPlannerLogic;
  const SEARCH_TAGS=[['code','Course code'],['major','Major'],['minor','Minor'],['gened','GenEd'],['interest','Interest']];
  const programCourseIds = () => (api().state.minors||[]).flatMap(id=>api().programs[id]?.courses||[]);
  const categoryOf = id => L().courseCategory(id, api().catalog[id], programCourseIds());
  /** completed | planned (in a semester or elective slot) | staged (bucket) | none */
  function whereIs(id){const S=api(),at=S.locate(id);if(S.completed.has(id))return 'completed';if(at==='bucket')return 'staged';if(at||Object.values(S.state.electives).includes(id))return 'planned';return 'none'}
  const isSelectable = id => { const at=api().locate(id); return !!api().catalog[id] && !api().completed.has(id) && at!==null && !termById(at)?.past; };
  const safe = value => api().escape(String(value ?? ''));
  const issueText = issue => typeof issue === 'string' ? issue : issue.message || issue.reason || 'Review this requirement.';
  const termById = id => api().terms.find(term => term.id === id);
  const STATUS={completed:'Completed','no-record':'No record',ended:'Ended','in-progress':'In progress',upcoming:'Upcoming',planned:'Planned',leave:'Leave of absence'};
  const statusOf = term => api().statuses()[term.id];
  const openTerms = () => api().terms.filter(term => !api().closedReason(term));
  /** The semester "Add to" points at: the student's choice while it is open, else the first open one the live search doesn't own. */
  function searchTerm(){const open=openTerms();return (open.find(t=>t.id===courseSearchTerm)||open.find(t=>t.season!=='summer'&&!(liveMode()&&t.id===liveTermId()))||open[0])?.id||''}
  const termCourses = term => (api().state.degree[term] || []).filter(id => api().catalog[id]);
  const slotList = () => api().slots || [];
  const termSlots = term => slotList().filter(slot => slot.term === term);
  const courseReason = course => course.requirement || (course.required ? 'Major requirement' : 'Free elective');
  const formatDate = value => new Date(value).toLocaleString('en-US', { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' });
  const reviewLabel = () => ({ draft:'Draft plan', submitted:'Awaiting advisor review', 'changes-requested':'Changes requested', approved:'Approved in demo' }[api().state.review.status] || 'Draft plan');
  const allFutureCourses = () => api().terms.filter(term => !term.past).flatMap(term => termCourses(term.id));
  const slotFilled = slot => api().state.electives[slot.id] && api().catalog[api().state.electives[slot.id]];
  const futureCredits = term => termCourses(term.id).reduce((sum,id) => sum + api().catalog[id].credits,0) + termSlots(term.id).reduce((sum,slot) => sum + (slotFilled(slot)?.credits || 0),0);

  function notify(text) {
    api().state.review.notifications.push({id:`notice-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,text,read:false,createdAt:new Date().toISOString()});
  }

  function auditSummary(audit) {
    const openSlots = slotList().filter(slot => !slotFilled(slot)).length;
    if (audit.valid) return 'All required courses are placed, prerequisites are in order, and the demo plan reaches 120 credits.';
    const items = [];
    if (openSlots) items.push(`${openSlots} elective ${openSlots === 1 ? 'slot needs' : 'slots need'} a course`);
    if (audit.totalCredits < 120) items.push(`${120 - audit.totalCredits} credits still to plan`);
    if (audit.missing?.length) items.push(`${audit.missing.length} required ${audit.missing.length === 1 ? 'course is' : 'courses are'} missing`);
    return items.join(' · ') || 'Resolve the planning issues below before submitting for review.';
  }

  function render() {
    const shell = document.querySelector('[data-screen="requirements"] .degree-shell');
    if (!shell || !api()) return;
    const S = api(), audit = S.degreeAudit();
    const historical = S.historicalCredits || 82;
    [...selected].forEach(id=>{if(!isSelectable(id))selected.delete(id)});
    const focus=document.activeElement?.id,scroller=shell.querySelector('.degree-calendar-scroll'),scroll=scroller&&!enterView?[scroller.scrollLeft,scroller.scrollTop]:null;
    const toPlan=Math.max(0,120-audit.totalCredits),timeline=S.state.timeline,full=view==='full';
    shell.innerHTML = `
      <header class="dp-header">
        <div class="dp-title"><h1>Degree Planner</h1>
          <p>Computer Science, B.S. · ${safe(termById(timeline.start)?.label||'')} to ${safe(termById(timeline.end)?.label||'')} <button type="button" class="dp-link" id="dp-edit-timeline" data-degree-action="edit-timeline" aria-haspopup="dialog">Edit timeline</button></p>
          ${liveMode()?'<span class="api-prototype-label" title="The semester you plan in Plan My Semester is live. Other semesters and degree requirements use sample data.">Next semester synced · Other terms demo</span>':''}</div>
        <div class="dp-progress"><div class="degree-credit-summary" aria-label="Degree progress"><strong>${historical}/120 credits completed</strong><span>${audit.plannedCredits} planned</span><span>${toPlan} to plan</span></div>
          <div class="dp-progress-bar" aria-hidden="true"><i class="done" style="width:${Math.min(100,historical/1.2)}%"></i><i class="planned" style="width:${Math.min(100-historical/1.2,audit.plannedCredits/1.2)}%"></i></div></div>
        ${renderProfile()}
      </header>
      <section class="degree-course-search dp-search" aria-label="Search courses, minors and concentrations">
        <div class="dp-search-row">
          <label class="dp-search-input"><span class="syllo-sr-only">Search courses, minors, concentrations and interests</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/></svg><input id="degree-course-query" type="search" placeholder="Search courses, a minor or concentration, or an interest" value="${safe(courseSearchQuery)}" autocomplete="off" aria-controls="degree-course-results" aria-expanded="${courseSearchOpen}" aria-describedby="dp-search-tags-label"></label>
          <div class="dp-search-tags" role="group" aria-labelledby="dp-search-tags-label"><span id="dp-search-tags-label" class="dp-search-tags-label">Filter</span>${SEARCH_TAGS.map(([id,label])=>`<button type="button" class="dp-tag tag-${id}" data-degree-tag="${id}" aria-pressed="${searchTags.has(id)}">${label}</button>`).join('')}</div>
          <label class="dp-search-term"><span>Add to</span><select id="degree-course-term">${openTerms().map(term=>`<option value="${term.id}" ${term.id===searchTerm()?'selected':''}>${safe(term.label)}</option>`).join('')}</select></label>
        </div>
      </section>
      <div class="dp-calendar-head">
        <h2 id="dp-calendar-title">${full?'Full plan':'Your next semesters'}</h2>
        <div class="dp-legend" aria-label="Course color key">${Object.entries(L().CATEGORIES).map(([id,c])=>`<span class="cat-${id}"><i aria-hidden="true"></i>${safe(c.label)}</span>`).join('')}</div>
        <div class="dp-tools">
          <button type="button" class="button quiet dp-inspector-toggle" data-degree-action="toggle-inspector" aria-expanded="false" aria-controls="dp-inspector">Requirements & staged (${S.state.bucket.length})</button>
          <div class="dp-history" role="group" aria-label="Undo and redo">
            <button type="button" class="dp-icon-button" data-degree-action="undo" ${S.canUndo?'':'disabled'} aria-label="${S.canUndo?`Undo: ${safe(S.undoLabel)}`:'Undo, nothing to undo'}" title="Undo (Ctrl or ⌘ + Z)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg></button>
            <button type="button" class="dp-icon-button" data-degree-action="redo" ${S.canRedo?'':'disabled'} aria-label="${S.canRedo?`Redo: ${safe(S.redoLabel)}`:'Redo, nothing to redo'}" title="Redo (Ctrl or ⌘ + Shift + Z)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg></button>
          </div>
          <button class="dp-icon-button" type="button" data-degree-action="open-degree-ai" aria-label="Open Syllo AI" aria-controls="ai-widget-window" title="Syllo AI">&#10022;</button>
          <button type="button" class="button primary dp-view-toggle" id="dp-view-toggle" data-degree-action="toggle-view">${full?'Back to Planner':'View Full Planner'}</button>
        </div>
      </div>
      <div class="dp-workspace">
      <section class="degree-four-year-plan" aria-labelledby="dp-calendar-title">
        <div class="degree-calendar-scroll" tabindex="0" role="region" aria-label="${full?'Degree plan, all semesters':'Degree plan, current semesters'}">${full?renderFull():renderFocus()}</div>
        <div class="dp-selection-bar" id="dp-selection-bar" role="region" aria-label="Selected courses" hidden></div>
      </section>
      <aside class="dp-inspector" id="dp-inspector" aria-label="Requirements and course search" hidden>
        <div class="dp-inspector-head"><h2>Plan tools</h2><button type="button" class="dp-icon-button" data-degree-action="close-inspector" aria-label="Close plan tools">&times;</button></div>
        <div id="degree-course-results" class="degree-course-results" hidden></div>
        ${renderBucket()}
      </aside>
      </div>
      <section class="degree-review-callout dp-review ${audit.valid?'ready':''}" aria-label="Plan review">
        <div class="dp-review-status"><strong>${audit.valid?`Your plan is ready for review. Graduation: ${safe(audit.graduation)}`:'Finish your graduation plan.'}</strong><span class="degree-review-status">${safe(reviewLabel())}</span></div>
        ${!audit.valid && audit.issues?.length?`<details class="degree-audit-details dp-issues"><summary>${audit.issues.length} ${audit.issues.length===1?'item needs':'items need'} attention</summary><ul>${audit.issues.map(issue=>`<li>${safe(issueText(issue))}</li>`).join('')}</ul></details>`:''}
        <button class="button primary" type="button" data-degree-action="submit-review" ${!audit.valid || S.state.review.status==='submitted' || S.state.review.status==='approved'?'disabled':''}>${S.state.review.status==='submitted'?'Sent for review':S.state.review.status==='approved'?'Plan approved':'Send to advisor'}<span>→</span></button>
        <p class="degree-demo-note">Demo curriculum and rules for exploring Syllo, not an official Lehigh degree audit.</p>
      </section>`;
    enterView=false;
    if(scroll){const next=shell.querySelector('.degree-calendar-scroll');next.scrollLeft=scroll[0];next.scrollTop=scroll[1];}
    renderTimelineDialog();
    renderCourseResults();
    renderSelectionBar();
    if (pickerSlot) renderPickerResults();
    if (focus && focus !== 'degree-course-query' && !document.activeElement?.closest('#dp-timeline-dialog')) document.getElementById(focus)?.focus({preventScroll:true});
  }

  function renderProfile(){
    const S=api(),advisor=S.state.role==='advisor';
    return `<div class="dp-profile"><button type="button" class="dp-profile-button" id="dp-profile-button" data-degree-action="toggle-profile" aria-haspopup="menu" aria-expanded="${profileOpen}" aria-controls="dp-profile-menu"><span class="dp-avatar" aria-hidden="true">DH</span><span class="dp-profile-name">David Hwang</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
      <div class="dp-profile-menu" id="dp-profile-menu" role="menu" aria-labelledby="dp-profile-button" ${profileOpen?'':'hidden'}><p class="dp-profile-meta" role="none">${advisor?'Advisor demo':'Student demo'}</p><button type="button" role="menuitem" data-action="open-schedules">Plan My Semester</button><button type="button" role="menuitem" data-action="open-advisor">Advisor portal</button><button type="button" role="menuitem" data-action="open-saved">Saved schedules</button><button type="button" role="menuitem" data-action="switch-role">Switch to ${advisor?'student':'advisor'} demo</button></div></div>`;
  }

  function trackerMarkup({label,category,completed,planned,staged,total,unassigned}){
    const pct=n=>total?Math.min(100,n/total*100):0;
    const spoken=`${label}: ${completed} of ${total} credits completed, ${planned} planned, ${staged} staged${unassigned!==undefined?`, ${unassigned} unassigned`:''}`;
    return `<article class="dp-tracker cat-${category}"><div class="dp-tracker-head"><i aria-hidden="true"></i><strong>${safe(label)}</strong></div><p><b>${completed} / ${total}</b> credits completed</p><div class="dp-meter" role="img" aria-label="${safe(spoken)}"><span class="done" style="width:${pct(completed)}%"></span><span class="planned" style="width:${pct(planned)}%"></span><span class="staged" style="width:${pct(staged)}%"></span></div><small>${planned} planned · ${staged} staged${unassigned!==undefined?` · <b>${unassigned} unassigned</b>`:''}</small></article>`;
  }
  function renderBucket(){
    const S=api(),staged=S.state.bucket.filter(id=>S.catalog[id]);
    const groups=S.requirementGroups.map(group=>{const p=L().creditProgress(group.courses,S.catalog,whereIs);return trackerMarkup({label:group.label,category:group.category,completed:p.completedCredits,planned:p.plannedCredits,staged:p.stagedCredits,total:group.credits})});
    const minors=(S.state.minors||[]).map(pid=>{const program=S.programs[pid];if(!program)return '';const p=L().creditProgress(program.courses,S.catalog,whereIs);return trackerMarkup({label:program.name,category:'minor',completed:p.completedCredits,planned:p.plannedCredits,staged:p.stagedCredits,total:p.totalCredits,unassigned:p.totalCredits-p.completedCredits-p.plannedCredits})});
    return `<section class="degree-bucket" aria-labelledby="degree-bucket-title">
      <div class="dp-bucket-head"><h2 id="degree-bucket-title">Requirements &amp; unassigned courses</h2><span>${staged.length} staged · drag one into a semester, or drag a planned course here to unassign it</span></div>
      <div class="dp-bucket-body"><div class="dp-trackers" role="list" aria-label="Elective and minor progress">${[...groups,...minors].map(card=>`<div role="listitem">${card}</div>`).join('')}</div>
      <div class="dp-bucket-drop" data-degree-bucket role="list" aria-label="Staged courses, not yet in a semester">${staged.length?staged.map(id=>`<div role="listitem">${renderDegreeCourse(id,'bucket')}</div>`).join(''):'<p class="dp-bucket-empty">Search for a minor, concentration or course and choose <b>Stage</b>, or drag a planned course here. Staged courses wait here until you place them.</p>'}</div></div>
    </section>`;
  }

  function renderSelectionBar(){
    const bar=document.getElementById('dp-selection-bar');if(!bar)return;
    const ids=[...selected];
    document.querySelectorAll('[data-degree-course]').forEach(card=>{const on=selected.has(card.dataset.degreeCourse);card.classList.toggle('is-selected',on);card.querySelector('.degree-course-info')?.setAttribute('aria-description',on?'Selected':'');card.querySelector('.dp-select')?.setAttribute('aria-pressed',String(on))});
    bar.hidden=!ids.length;
    if(!ids.length){bar.innerHTML='';return}
    const S=api();
    bar.innerHTML=`<strong>${ids.length} ${ids.length===1?'course':'courses'} selected</strong><label>Move to <select id="dp-move-target"><option value="bucket">Staging area</option>${openTerms().filter(t=>!(liveMode()&&t.id===liveTermId())).map(t=>`<option value="${t.id}">${safe(t.label)}</option>`).join('')}</select></label><button type="button" class="button primary" data-degree-action="move-selected">Move</button><button type="button" class="button quiet" data-degree-action="remove-selected">Remove</button><button type="button" class="button quiet" data-degree-action="clear-selection">Clear</button><small>Drag any selected card to move them all · Delete removes · Esc clears</small>`;
  }
  function setSelection(ids){selected.clear();ids.forEach(id=>{if(isSelectable(id))selected.add(id)});renderSelectionBar()}
  function toggleSelected(id){if(!isSelectable(id))return;selected.has(id)?selected.delete(id):selected.add(id);renderSelectionBar()}
  function clearSelection(){if(selected.size){selected.clear();renderSelectionBar()}}
  function reportMove(result,to){
    const S=api();
    if(!result.ok){S.showToast('Courses stay in place',result.reasons.join(' '));return false}
    S.showToast(`${result.moved.length===1?S.catalog[result.moved[0]].code:result.moved.length+' courses'} moved`,to==='bucket'?(result.warnings?.length?result.warnings.join(' '):'In the staging area. Drag them into a semester when you are ready.'):`${termById(to).label} · Prerequisites and term offering checked.`);
    return true;
  }
  function moveSelection(to){const ids=[...selected];if(!ids.length)return;if(liveMode()&&to===liveTermId()){api().showToast('Use the live semester search','Add courses in Plan My Semester to update this semester.');return;}if(reportMove(api().moveCourses(ids,to),to))clearSelection()}
  function removeSelection(){
    const S=api(),removed=S.removeCourses([...selected]);
    if(removed.length){clearSelection();S.showToast(`${removed.length===1?S.catalog[removed[0]].code:removed.length+' courses'} removed`,'Press Ctrl or ⌘ + Z to undo.')}
  }

  function addCourseReasons(id){
    const S=api(),c=S.catalog[id],term=termById(searchTerm()),index=S.terms.indexOf(term),reasons=[];
    if(!c||S.closedReason(term))return [S.closedReason(term)||'Choose a future semester.'];
    if(liveMode()&&term.id===liveTermId())return ['Add live courses for this semester in Plan My Semester.'];
    if(S.completed.has(id))return ['Already completed'];
    const plannedTerm=S.terms.find(t=>termCourses(t.id).includes(id))||S.terms.find(t=>slotList().some(slot=>slot.term===t.id&&S.state.electives[slot.id]===id));
    // Staged (bucket) courses aren't "planned" yet, so they can still be added straight to a semester.
    if(plannedTerm)return [`Already planned · ${plannedTerm.label}`];
    if(!c.terms.includes(term.season))reasons.push(`Offered in ${c.terms.join(' and ')} only.`);
    c.prereqs.forEach(pre=>{if(!S.completed.has(pre)&&!S.terms.slice(0,index).some(t=>termCourses(t.id).includes(pre)))reasons.push(`Take ${S.catalog[pre].code} before ${term.label}.`)});
    const total=S.termCredits(term.id)+c.credits;
    if(total>S.maxTermCredits)reasons.push(`${term.label} would have ${total} credits; a semester can have at most ${S.maxTermCredits}.`);
    return reasons;
  }
  function syncInspector(){
    const panel=document.getElementById('dp-inspector'),holder=document.getElementById('degree-course-results');
    if(!panel)return;
    const open=inspectorOpen||!!(holder&&!holder.hidden);
    panel.hidden=!open;
    document.querySelector('.dp-workspace')?.classList.toggle('has-inspector',open);
    const toggle=document.querySelector('[data-degree-action="toggle-inspector"]');
    if(toggle){toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'Hide plan tools':`Requirements & staged (${api().state.bucket.length})`;}
  }
  function closeInspector(){
    inspectorOpen=false;courseSearchOpen=false;renderCourseResults();
  }
  function renderCourseResults(){
    const holder=document.getElementById('degree-course-results');if(!holder)return;
    const S=api(),result=L().degreeSearch(S.catalog,S.programs,courseSearchQuery,[...searchTags],programCourseIds());
    const open=courseSearchOpen&&(courseSearchQuery.trim()||searchTags.size);
    holder.hidden=!open;
    syncInspector();
    document.getElementById('degree-course-query').setAttribute('aria-expanded',String(!!open));
    if(!open){holder.innerHTML='';return}
    const total=result.programs.length+result.courses.length;
    const programMarkup=result.programs.map(pid=>{
      const p=S.programs[pid],declared=(S.state.minors||[]).includes(pid),toStage=p.courses.filter(id=>whereIs(id)==='none'),credits=p.courses.reduce((n,id)=>n+(S.catalog[id]?.credits||0),0);
      return `<article class="dp-program-result cat-minor"><div><span class="dp-cat-tag">${p.kind==='minor'?'Minor':'Concentration'}</span><strong>${safe(p.name)}</strong><p>${p.courses.length} courses · ${credits} credits · ${p.courses.map(id=>safe(S.catalog[id].code)).join(', ')}</p>${declared?'<small>In your plan</small>':''}</div><div class="degree-search-result-actions"><button type="button" class="button primary" data-degree-action="add-program" data-program="${pid}" ${declared&&!toStage.length?'disabled':''}>${declared&&!toStage.length?'Added':declared?`Stage ${toStage.length} remaining`:`Add ${p.kind} · stage ${toStage.length}`}</button></div></article>`;
    }).join('');
    const courseMarkup=result.courses.map(id=>{
      const c=S.catalog[id],reasons=addCourseReasons(id),cat=categoryOf(id),where=whereIs(id);
      return `<article class="cat-${cat}"><div><span class="dp-cat-tag">${safe(L().CATEGORIES[cat].label)}</span><strong>${safe(c.code)} · ${safe(c.name)}</strong><p>${c.credits} ${c.credits===1?'credit':'credits'} · ${safe(c.requirement)}</p><small>Prerequisites: ${c.prereqs.length?c.prereqs.map(pre=>safe(S.catalog[pre].code)).join(', '):'None in demo'}</small>${reasons.length?`<span class="degree-search-reason">${safe(reasons.join(' '))}</span>`:''}</div><div class="degree-search-result-actions"><button type="button" class="button quiet" data-degree-action="details" data-course="${id}">Details</button><button type="button" class="button quiet" data-degree-action="stage-course" data-course="${id}" ${where==='none'?'':'disabled'}>${where==='staged'?'Staged':'Stage'}</button><button type="button" class="button primary" data-degree-action="add-search-course" data-course="${id}" ${reasons.length?'disabled':''}>Add to ${safe(termById(searchTerm())?.label||'semester')}</button></div></article>`;
    }).join('');
    holder.innerHTML=`<div class="degree-search-result-heading"><span>${total} ${total===1?'result':'results'}${searchTags.size?` · filtered by ${[...searchTags].map(t=>SEARCH_TAGS.find(([id])=>id===t)[1]).join(', ')}`:''}</span><button type="button" data-degree-action="close-course-search" aria-label="Close search results">×</button></div>${programMarkup}${courseMarkup}${total?'':'<p class="degree-search-empty">No matches. Try a course code like “cse 17”, a minor, or another interest.</p>'}`;
  }
  function addSearchCourse(id){
    const S=api(),reasons=addCourseReasons(id);if(reasons.length){S.showToast('Course cannot be added',reasons.join(' '));return;}
    const target=searchTerm(),c=S.catalog[id],slot=!c.required?slotList().find(slot=>!S.state.electives[slot.id]):null;
    courseSearchOpen=false;
    S.change(`Add ${c.code} to degree plan`,state=>{
      state.bucket=state.bucket.filter(x=>x!==id);
      if(slot){state.electives[slot.id]=id;state.preferences.degreeElectiveTerms={...state.preferences.degreeElectiveTerms,[slot.id]:target};}
      else state.degree[target].push(id);
    });
    S.showToast(`${c.code} added`,`${termById(target).label}${slot?' · Elective slot filled':''}`);
  }

  /** The focused view: last finished semester, then the next ones to study in, joined by one line of time. */
  function renderFocus(){
    const S=api(),shown=L().focusTerms(S.terms,S.statuses());
    return `<div class="degree-semester-calendar dp-board is-focus ${enterView?'is-entering':''}">${shown.map(renderTerm).join('')}</div>`;
  }
  /** The whole plan: one column per academic year, fall above spring above summer. */
  function renderFull(){
    const S=api(),years=L().academicYears(S.terms);
    return `<div class="degree-semester-calendar dp-board is-full ${enterView?'is-entering':''}" style="--dp-years:${years.length}">${years.map(year=>`<section class="dp-year" aria-label="Year ${year.number}, ${year.label}"><h3 class="dp-year-head">Year ${year.number} <span>${year.label}</span></h3>${year.terms.map(renderTerm).join('')}</section>`).join('')}
      <button type="button" class="dp-extend" data-degree-action="extend-timeline"><span aria-hidden="true">＋</span>Add ${safe(L().parseTerm(L().nextRegularTerm(S.state.timeline.end)).label)}</button></div>`;
  }

  /** The frame every semester shares: where it is in time, its name and its credits. */
  function termFrame(term,{credits,note='',body,foot='',live=false}){
    const status=statusOf(term),locked=term.past||['leave','ended'].includes(status),heading=view==='full'?'h4':'h3';
    return `<section class="dp-term is-${status} in-${term.season} ${locked?'is-locked':'is-future'} ${live?'api-degree-term':''}" data-degree-term="${safe(term.id)}" aria-label="${safe(term.label)}, ${safe(STATUS[status].toLowerCase())}">
      <p class="dp-term-status"><i aria-hidden="true"></i>${safe(STATUS[status])}</p>
      <div class="dp-term-card"><header class="dp-term-head"><${heading}>${safe(term.label)}</${heading}>${credits===null?'':`<p><strong>${credits}</strong> credits</p>`}</header>
      ${note?`<p class="dp-term-note">${safe(note)}</p>`:''}${body?`<div class="dp-term-courses">${body}</div>`:''}${foot}</div></section>`;
  }

  function renderTerm(term) {
    const S=api(),status=statusOf(term),live=liveMode()&&term.id===liveTermId();
    if(term.leave)return termFrame(term,{credits:null,note:live&&semesterPlan.courses.length?`Plan My Semester still has ${semesterPlan.courses.length} ${semesterPlan.courses.length===1?'course':'courses'} for this semester.`:'No courses this semester.'});
    if(live)return renderLiveTerm(term);
    const ids=termCourses(term.id),slots=term.past?[]:termSlots(term.id);
    const recorded=S.historicalTermCredits[term.id],listed=ids.reduce((sum,id)=>sum+S.catalog[id].credits,0);
    const body=ids.map(id=>renderDegreeCourse(id,term)).join('')+slots.map(slot=>renderSlot(slot)).join('');
    if(term.past)return termFrame(term,{credits:recorded??null,body,note:recorded===undefined?'Nothing on your record for this semester.':!ids.length?'Your record has no course list for this semester.':listed<recorded?`Your record lists ${listed} of these credits by course.`:''});
    const open=!S.closedReason(term),weekly=term.id===S.nextTerm&&!liveMode();
    return termFrame(term,{credits:futureCredits(term),body,
      note:status==='ended'?'This semester is over, but it isn’t on your record yet.':!body?(term.season==='summer'?'No course in this catalog is offered in summer.':'No courses yet. Add one, or drag one here.'):'',
      foot:open?`<div class="dp-term-foot"><button type="button" class="dp-link" data-degree-action="add-to-term" data-term="${safe(term.id)}" aria-label="Add a course to ${safe(term.label)}">＋ Add course</button>${weekly?'<button type="button" class="dp-link" data-action="degree-to-calendar">Open weekly calendar →</button>':''}</div>`:''});
  }

  function renderLiveTerm(term){
    const courses=semesterPlan.courses,credits=courses.reduce((sum,c)=>sum+(c.credits||0),0),unknown=courses.some(c=>c.credits===null),active=statusOf(term)==='in-progress';
    return termFrame(term,{live:true,credits:`${credits}${unknown?'+':''}`,note:courses.length?'':'Nothing here yet. Courses you add in Plan My Semester appear here.',
      body:courses.map(c=>`<article class="degree-course cat-elective api-degree-course" data-api-degree-course="${safe(c.courseId)}" data-section-state="${c.crns.length?'chosen':'planned'}"><button class="degree-course-info" type="button" data-degree-action="live-details" data-course="${safe(c.courseId)}"><span class="dp-code">${safe(c.courseId.replace('-',' '))}</span><strong>${safe(c.title)}</strong><span class="dp-meta"><span>${c.credits===null?'Credits unavailable':`${c.credits} cr`}</span><span class="api-degree-status">${c.crns.length?(c.hasMeetings?(active?'In progress':'On your calendar'):'TBA / arranged'):'Choose sections'}</span></span></button></article>`).join(''),
      foot:`<div class="dp-term-foot"><button type="button" class="dp-link" data-action="degree-to-calendar">Open Plan My Semester →</button></div>`});
  }

  function renderDegreeCourse(id,term) {
    const c=api().catalog[id],from=term==='bucket'?'bucket':term.id,locked=term!=='bucket'&&term.past,cat=categoryOf(id),info=L().CATEGORIES[cat];
    const progress=locked?(api().completed.has(id)?'Completed':'On record'):from==='bucket'?'Staged':({'in-progress':'In progress',ended:'Not recorded yet'}[statusOf(term)]||'Planned');
    return `<article class="degree-course cat-${cat} ${locked?'is-completed':''} ${selected.has(id)?'is-selected':''}" draggable="${!locked}" data-degree-course="${safe(id)}" data-degree-from="${safe(from)}"><button class="degree-course-info" data-degree-action="details" data-course="${safe(id)}" type="button" title="${safe(courseReason(c))}${locked?'':' · Shift+click to select'}"><span class="dp-code">${safe(c.code)}</span><strong>${safe(c.name)}</strong><span class="dp-meta"><span>${c.credits} cr</span><span>${safe(info.label)}<span class="syllo-sr-only">: ${safe(info.name)}</span></span><span>${progress}</span></span></button>${locked?'':`<button type="button" class="dp-select" data-degree-action="select-course" data-course="${safe(id)}" aria-pressed="${selected.has(id)}" aria-label="Select ${safe(c.code)} to move or remove it" title="Select to move or remove"></button>`}${from==='bucket'?`<button type="button" class="dp-card-remove" data-degree-action="unstage" data-course="${safe(id)}" aria-label="Remove ${safe(c.code)} from the staging area" title="Remove from staging">×</button>`:''}</article>`;
  }

  function renderSlot(slot) {
    const c=slotFilled(slot);
    if (!c) { const room=Math.max(0,api().maxTermCredits-api().termCredits(slot.term)); return `<button type="button" class="degree-elective-slot" data-degree-action="choose-elective" data-slot="${safe(slot.id)}"><span aria-hidden="true">＋</span><strong>Choose an elective</strong><small>Up to ${room} cr</small></button>`; }
    const id=api().state.electives[slot.id];
    const cat=categoryOf(id);
    return `<article class="degree-course elective-filled cat-${cat}" draggable="true" data-degree-course="${safe(id)}" data-degree-from="${safe(slot.term)}" data-degree-slot="${safe(slot.id)}"><button class="degree-course-info" type="button" data-degree-action="details" data-course="${safe(id)}"><span class="dp-code">${safe(c.code)}</span><strong>${safe(c.name)}</strong><span class="dp-meta"><span>${c.credits} cr</span><span>Free elective</span><span>Planned</span></span></button><div class="degree-slot-actions"><button type="button" data-degree-action="choose-elective" data-slot="${safe(slot.id)}">Change</button><button type="button" data-degree-action="clear-elective" data-slot="${safe(slot.id)}" aria-label="Remove ${safe(c.code)} from elective slot">Remove</button></div></article>`;
  }

  function renderGroup() {
    const holder=document.getElementById('degree-group-detail');
    if(!holder)return;
    const S=api(), planned=new Set(allFutureCourses());
    let ids=[];
    let description='';
    if(activeGroup==='major'){ids=Object.keys(S.catalog).filter(id=>S.catalog[id].required&&/major|core|capstone/i.test(courseReason(S.catalog[id])));description='Required major courses are prefilled in the template. Each move checks prerequisites and demo term offerings.';}
    else if(activeGroup==='minor'){ids=Object.keys(S.catalog).filter(id=>/minor/i.test(courseReason(S.catalog[id])));description='These courses contribute to the Data Science minor in this demo plan.';}
    else if(activeGroup==='general'){ids=Object.keys(S.catalog).filter(id=>S.catalog[id].required&&/humanit|general/i.test(courseReason(S.catalog[id])));description='The transcript contains completed general education coursework. The remaining humanities course is shown below.';}
    else {ids=slotList().map(slot=>S.state.electives[slot.id]).filter(Boolean);description='Two free elective slots remain in the template. Choose a course of any credit amount, as long as the semester stays at 21 credits or fewer.';}
    holder.innerHTML=`<p>${safe(description)}</p><div class="degree-requirement-list">${ids.map(id=>{const c=S.catalog[id],completed=S.completed.has(id),isPlanned=planned.has(id)||activeGroup==='electives';return `<button type="button" data-degree-action="details" data-course="${safe(id)}"><span><strong>${safe(c.code)}</strong> ${safe(c.name)}</span><em class="${completed?'done':isPlanned?'planned':'remaining'}">${completed?'Completed':isPlanned?'Planned':'Remaining'}</em></button>`;}).join('')||'<span class="degree-muted">Choose an elective in the plan below.</span>'}</div>`;
  }

  function electiveEligibility(id,slot) {
    return api().electiveReasons(id,slot.id);
  }

  /* ---------- Timeline: start, graduation, summers and leaves ---------- */
  function timelineDialog(){
    let dialog=document.getElementById('dp-timeline-dialog');
    if(!dialog){dialog=document.createElement('dialog');dialog.id='dp-timeline-dialog';dialog.className='dp-timeline';dialog.setAttribute('aria-labelledby','dp-timeline-title');document.body.append(dialog);dialog.addEventListener('close',()=>{timelineNotice='';timelinePending=null;document.getElementById('dp-edit-timeline')?.focus({preventScroll:true})});dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close()});}
    return dialog;
  }
  function renderTimelineDialog(){
    const dialog=document.getElementById('dp-timeline-dialog');if(!dialog?.open)return;
    const S=api(),logic=L(),{start,end,summers}=S.state.timeline,focus=document.activeElement?.id,scrolled=dialog.querySelector('.dp-timeline-list')?.scrollTop||0;
    const first=logic.parseTerm(start).order,last=logic.parseTerm(end).order,firstRecord=Math.min(...Object.keys(S.historicalTermCredits).map(id=>logic.parseTerm(id).order)),lastRecord=Math.max(...Object.keys(S.historicalTermCredits).map(id=>logic.parseTerm(id).order));
    const range=(from,to,keep)=>Array.from({length:to-from+1},(_,i)=>logic.parseTerm(logic.termAt(from+i))).filter(keep);
    const option=(term,chosen,text=term.label)=>`<option value="${term.id}" ${term.id===chosen?'selected':''}>${safe(text)}</option>`;
    const starts=range(Math.min(first,firstRecord-12),firstRecord,t=>t.season!=='summer'||t.id===start),ends=range(lastRecord+1,Math.max(last,first+30),()=>true);
    const addable=range(Math.max(first,lastRecord+1),last,t=>t.season==='summer'&&!S.terms.some(x=>x.id===t.id)),statuses=S.statuses();
    dialog.innerHTML=`<div class="dp-timeline-head"><h2 id="dp-timeline-title">Your timeline</h2><button type="button" class="dp-icon-button" data-degree-action="close-timeline" aria-label="Close timeline">&times;</button></div>
      <div class="dp-timeline-range"><label>First semester<select id="dp-timeline-start">${starts.map(t=>option(t,start)).join('')}</select></label><label>Expected graduation<select id="dp-timeline-end">${ends.map(t=>option(t,end,`${t.label} (${logic.graduationLabel(t.id)})`)).join('')}</select></label></div>
      <div class="dp-timeline-alert" role="alert">${timelinePending?`<p><strong>${timelinePending.terms.map(safe).join(' and ')} ${timelinePending.terms.length===1?'has':'have'} planned courses:</strong> ${timelinePending.displaced.map(id=>safe(S.catalog[id].code)).join(', ')}. They will wait in your staging area until you place them again.</p><div><button type="button" class="button primary" id="dp-timeline-confirm" data-degree-action="confirm-timeline">Move to staging and continue</button><button type="button" class="button quiet" data-degree-action="cancel-timeline">Cancel</button></div>`:timelineNotice?`<p>${safe(timelineNotice)}</p>`:''}</div>
      <ul class="dp-timeline-list">${S.terms.map(t=>{const status=statuses[t.id],courses=t.past?0:liveMode()&&t.id===liveTermId()?semesterPlan.courses.length:termCourses(t.id).length+termSlots(t.id).filter(slotFilled).length;return `<li class="is-${status}"><span><strong>${safe(t.label)}</strong><small>${t.recorded?'Completed · on your record':`${safe(STATUS[status])}${courses?` · ${courses} ${courses===1?'course':'courses'}`:''}`}</small></span>${t.recorded?'':`<label><input type="checkbox" id="dp-leave-${t.id}" data-timeline-leave="${t.id}" ${t.leave?'checked':''}>Leave of absence</label>`}${summers.includes(t.id)&&!t.recorded?`<button type="button" class="dp-link" data-degree-action="remove-summer" data-term="${t.id}" aria-label="Remove ${safe(t.label)}">Remove</button>`:t.id===end&&last>lastRecord+1?`<button type="button" class="dp-link" data-degree-action="remove-last" aria-label="Remove ${safe(t.label)}">Remove</button>`:''}</li>`}).join('')}</ul>
      <div class="dp-timeline-add"><button type="button" class="button quiet" id="dp-timeline-extend" data-degree-action="extend-timeline">＋ Add ${safe(logic.parseTerm(logic.nextRegularTerm(end)).label)}</button>${addable.map(t=>`<button type="button" class="button quiet" data-degree-action="add-summer" data-term="${t.id}">＋ ${safe(t.label)}</button>`).join('')}</div>
      <p class="dp-timeline-note">Semesters on your record can’t be removed. Undo reverses any change here.</p>`;
    dialog.querySelector('.dp-timeline-list').scrollTop=scrolled;
    if(timelinePending)document.getElementById('dp-timeline-confirm').focus();else if(focus)document.getElementById(focus)?.focus({preventScroll:true});
    // The button that was used may be gone now; keep the keyboard inside the dialog.
    if(!dialog.contains(document.activeElement))dialog.querySelector('[data-degree-action="close-timeline"]').focus({preventScroll:true});
  }
  function openTimeline(){const dialog=timelineDialog();if(!dialog.open)dialog.showModal();renderTimelineDialog();document.getElementById('dp-timeline-start')?.focus();
    // Recorded semesters can't change, so the list opens on the last one of them.
    const list=dialog.querySelector('.dp-timeline-list'),recorded=api().terms.filter(t=>t.recorded).length;if(recorded>1)list.scrollTop=list.children[recorded-1].offsetTop-list.children[0].offsetTop;}
  /** One timeline edit. Planned courses are only ever moved after the student says so, and live courses are never touched from here. */
  function editTimeline(patch,label,stage=false){
    const S=api(),next={...S.state.timeline,...patch},live=termById(liveTermId()),order=live?.order;
    timelineNotice='';timelinePending=null;
    if(liveMode()&&live&&!live.leave&&semesterPlan.courses.length&&((next.leaves||[]).includes(live.id)||L().parseTerm(next.end).order<order))timelineNotice=`${live.label} has courses in Plan My Semester. Remove them there first.`;
    else{
      const result=S.changeTimeline(patch,{stage,label});
      if(result.ok){if(result.staged.length)S.showToast(`${result.staged.length} ${result.staged.length===1?'course':'courses'} moved to staging`,'Open Requirements & staged to place them again.');}
      else if(result.displaced)timelinePending={patch,label,...result};
      else timelineNotice=result.reason;
    }
    if(!document.getElementById('dp-timeline-dialog')?.open&&(timelineNotice||timelinePending))openTimeline();
    renderTimelineDialog();
  }

  function showPicker(slotId) {
    const slot=slotList().find(item=>item.id===slotId);if(!slot)return;
    pickerSlot=slotId;pickerQuery='';pickerReturnFocus=document.activeElement;
    const modal=document.getElementById('degree-elective-dialog');
    modal.innerHTML=`<div class="degree-dialog-backdrop" data-degree-action="close-picker"></div><section class="degree-dialog-card" role="dialog" aria-modal="true" aria-labelledby="degree-picker-title"><div class="degree-dialog-heading"><div><span class="features-kicker">ELECTIVE EXPLORER</span><h2 id="degree-picker-title">Choose an elective for ${safe(termById(slot.term).label)}</h2><p>Any number of credits · ${safe(termById(slot.term).label)} has ${api().termCredits(slot.term)-(api().catalog[api().state.electives[slot.id]]?.credits||0)} of ${api().maxTermCredits} credits planned · Demo catalog</p></div><button type="button" class="degree-dialog-close" data-degree-action="close-picker" aria-label="Close elective explorer">×</button></div><label class="degree-picker-search"><span>Search by name, course code, or interest</span><input id="degree-elective-search" type="search" autocomplete="off" placeholder="Try art, economics, or technology"></label><div id="degree-picker-results" class="degree-picker-results" aria-live="polite"></div></section>`;
    modal.classList.remove('hidden');renderPickerResults();document.getElementById('degree-elective-search').focus();
  }

  function renderPickerResults() {
    const holder=document.getElementById('degree-picker-results'),slot=slotList().find(item=>item.id===pickerSlot);if(!holder||!slot)return;
    const S=api(),query=pickerQuery.trim().toLowerCase();
    const matches=Object.entries(S.catalog).filter(([,c])=>!c.required&&[c.code,c.name,c.interest,c.description].join(' ').toLowerCase().includes(query));
    holder.innerHTML=matches.map(([id,c])=>{const reasons=electiveEligibility(id,slot);return `<article><div><span>${safe(c.code)} · ${c.credits} ${c.credits===1?'credit':'credits'}</span><h3>${safe(c.name)}</h3><p>${safe(c.description||'No description available.')}</p><small>${safe(c.interest||'General interest')} · ${safe((c.terms||[]).join(' / ')||'Term not provided')}</small><small>Prerequisites: ${c.prereqs?.length?c.prereqs.map(p=>safe(S.catalog[p]?.code||p)).join(', '):'None in this demo'}</small>${reasons.length?`<p class="degree-picker-warning">${safe(reasons.join(' '))}</p>`:''}</div><div class="degree-picker-actions"><button type="button" class="button quiet" data-degree-action="details" data-course="${safe(id)}">Details</button><button type="button" class="button primary" data-degree-action="select-elective" data-course="${safe(id)}" ${reasons.length?'disabled':''}>Choose course</button></div></article>`;}).join('')||'<div class="empty-state">No matching demo electives. Try a different search.</div>';
  }

  function closePicker() {
    pickerSlot=null;document.getElementById('degree-elective-dialog')?.classList.add('hidden');pickerReturnFocus?.isConnected&&pickerReturnFocus.focus();
  }

  function moveCourse(id,from,to) {
    if(from===to)return;
    const result=api().moveDegree(id,from,to);
    if(!result.ok){api().showToast('Course stays in place',(result.reasons||[]).map(issueText).join(' '));render();}
    else api().showToast(`${api().catalog[id].code} moved`,`${termById(to).label} · Prerequisites and term offering checked.`);
  }

  function renderAdvisor() {
    const shell=document.querySelector('[data-screen="advisor"] .advisor-shell');if(!shell||!api())return;
    const S=api(),audit=S.degreeAudit(),isAdvisor=S.state.role==='advisor';
    if(!isAdvisor&&!audit.valid){
      shell.innerHTML=`<div class="degree-page-heading"><div><span class="features-kicker">ACADEMIC ADVISOR PORTAL</span><h1>Finish your plan first.</h1><p>Your advisor can review a complete path to graduation.</p></div></div><section class="advisor-gate"><span class="advisor-gate-symbol">↗</span><h2>A few pieces are still missing.</h2><p>${safe(auditSummary(audit))}</p><ul>${(audit.issues||[]).map(issue=>`<li>${safe(issueText(issue))}</li>`).join('')}</ul><button type="button" class="button primary" data-degree-action="back-degree">Continue your degree plan <span>→</span></button><small>Advisor demo accounts can access the review at any time.</small></section>`;
      return;
    }
    const unread=S.state.review.notifications.filter(n=>!n.read).length;
    shell.innerHTML=`<div class="degree-page-heading"><div><span class="features-kicker">ACADEMIC ADVISOR PORTAL</span><h1>David Hwang’s degree plan</h1><p>${isAdvisor?'Review the full plan and leave feedback for David.':'Your degree plan and your advisor’s feedback, together.'}</p></div><span class="degree-demo-label">${isAdvisor?'Advisor demo':'Student demo'}</span></div>
      <section class="advisor-plan-summary"><div><strong>${safe(reviewLabel())}</strong><p>${audit.totalCredits} / 120 credits · ${audit.valid?`Planned graduation ${safe(audit.graduation||'May 2028')}`:'Graduation requirements incomplete'}</p></div>${!isAdvisor&&unread?`<button type="button" class="button quiet" data-degree-action="mark-feedback-read">${unread} new ${unread===1?'update':'updates'} · Mark read</button>`:''}${!isAdvisor&&audit.valid&&['draft','changes-requested'].includes(S.state.review.status)?'<button type="button" class="button primary" data-degree-action="submit-review">Send updated plan</button>':''}</section>
      <div class="advisor-connected-layout"><section class="advisor-full-plan"><div class="degree-section-heading"><h2>The complete degree plan</h2><p>Each course shows the requirement it fulfills.</p></div><div class="advisor-term-grid">${S.terms.map(term=>advisorTerm(term)).join('')}</div></section><aside class="advisor-feedback"><h2>Advisor feedback</h2><div class="advisor-feedback-list" id="advisor-feedback-list">${renderComments()}</div>${isAdvisor?`<form id="advisor-feedback-form"><label>Comment on<select id="advisor-feedback-course"><option value="">The entire degree plan</option>${allFutureCourses().concat(Object.values(S.state.electives).filter(Boolean)).map(id=>`<option value="${safe(id)}" ${reviewCourse===id?'selected':''}>${safe(S.catalog[id].code)} · ${safe(S.catalog[id].name)}</option>`).join('')}</select></label><label>Suggestion or comment<textarea id="advisor-feedback-input" rows="4" placeholder="Explain the change you recommend…" required>${safe(reviewDraft)}</textarea></label><button type="submit" class="button primary">Post feedback</button></form><div class="advisor-decision-actions"><button type="button" class="button quiet" data-degree-action="request-changes">Request changes</button><button type="button" class="button primary" data-degree-action="approve" ${!audit.valid||!['submitted','changes-requested'].includes(S.state.review.status)?'disabled':''}>Approve plan</button></div>${!audit.valid?'<p class="advisor-action-note">Approval becomes available once the graduation checks pass.</p>':S.state.review.status==='draft'?'<p class="advisor-action-note">The student must submit this version before approval.</p>':''}`:'<p class="advisor-action-note">Feedback and decisions appear here when your advisor reviews your plan. Use the degree planner to make changes.</p>'}</aside></div>
      <p class="degree-demo-note">Demo collaboration is saved in this browser. Use the advisor demo role to try commenting and approval; no message is sent to a real advisor.</p>`;
  }

  function advisorTerm(term) {
    const S=api(),ids=termCourses(term.id),slots=termSlots(term.id);
    if(term.leave)return `<article class="advisor-term"><div><h3>${safe(term.label)}</h3><span>Leave</span></div><p>Leave of absence.</p></article>`;
    return `<article class="advisor-term"><div><h3>${safe(term.label)}</h3><span>${term.past?'Completed':`${futureCredits(term)} cr`}</span></div>${ids.map(id=>`<button type="button" data-degree-action="details" data-course="${safe(id)}"><strong>${safe(S.catalog[id].code)} <small>${S.catalog[id].credits} cr</small></strong><span>${safe(S.catalog[id].name)}</span><em>${safe(courseReason(S.catalog[id]))}</em></button>`).join('')}${slots.map(slot=>{const c=slotFilled(slot);return c?`<button type="button" data-degree-action="details" data-course="${safe(S.state.electives[slot.id])}"><strong>${safe(c.code)} <small>${c.credits} cr</small></strong><span>${safe(c.name)}</span><em>Free elective</em></button>`:`<p class="advisor-empty-slot">Free elective · Unfilled</p>`;}).join('')}${!ids.length&&!slots.length?`<p>${term.past?'Recorded in the 82-credit transcript total.':'No courses planned.'}</p>`:''}</article>`;
  }

  function renderComments() {
    const S=api(),comments=S.state.review.comments;
    if(!comments.length)return '<p class="advisor-no-feedback">No feedback yet. Comments about the plan and individual courses will appear here.</p>';
    return comments.map(comment=>`<article class="advisor-feedback-item ${comment.type==='decision'?'decision':''}"><div><strong>Demo advisor</strong><time datetime="${safe(comment.createdAt)}">${safe(formatDate(comment.createdAt))}</time></div>${comment.courseId?`<button type="button" data-degree-action="details" data-course="${safe(comment.courseId)}">${safe(S.catalog[comment.courseId]?.code||comment.courseId)}</button>`:'<span>Entire degree plan</span>'}<p>${safe(comment.text)}</p></article>`).join('');
  }

  function submitReview() {
    const S=api(),audit=S.degreeAudit();
    if(!audit.valid){S.showToast('Complete your plan first',auditSummary(audit));return;}
    S.change('Submit plan for advisor review',state=>{state.review.status='submitted';state.review.submittedAt=new Date().toISOString();});
    S.showToast('Plan sent for demo review','Switch to the advisor demo role to review this degree plan.');
    S.navigate('advisor');
  }

  function postFeedback(event) {
    event.preventDefault();const S=api();if(S.state.role!=='advisor')return;
    const input=document.getElementById('advisor-feedback-input'),text=input.value.trim();if(!text){input.focus();return;}
    const courseId=document.getElementById('advisor-feedback-course').value||null;
    S.change('Advisor feedback',state=>{state.review.comments.push({id:`comment-${Date.now()}`,text,courseId,createdAt:new Date().toISOString(),type:'comment'});notify(`Your advisor commented on ${courseId?S.catalog[courseId].code:'your degree plan'}.`);});
    reviewDraft='';reviewCourse='';renderAdvisor();S.showToast('Feedback posted','David will see a new feedback notification in the student demo.');
  }

  function decide(status) {
    const S=api();if(S.state.role!=='advisor')return;
    if(status==='approved'&&(!S.degreeAudit().valid||!['submitted','changes-requested'].includes(S.state.review.status))){S.showToast('Plan cannot be approved yet','The student must submit a complete graduation plan.');return;}
    const text=status==='approved'?'Your degree plan is approved in this demo.':'Changes requested. Review the advisor’s comments and update your degree plan.';
    S.change('Advisor review decision',state=>{state.review.status=status;state.review.comments.push({id:`decision-${Date.now()}`,text,courseId:null,createdAt:new Date().toISOString(),type:'decision'});notify(status==='approved'?'Your advisor approved your degree plan.':'Your advisor requested changes to your degree plan.');});
    S.showToast(status==='approved'?'Demo plan approved':'Changes requested','The student demo has a new notification.');
  }

  function init() {
    if(initialized||!api())return;initialized=true;
    document.addEventListener('syllo:semester-plan',event=>{
      const plan=event.detail;
      if(!liveMode()||!plan||typeof plan.term!=='string'||typeof plan.name!=='string'||!Array.isArray(plan.courses))return;
      semesterPlan={term:plan.term,name:plan.name,courses:plan.courses.filter(c=>c&&typeof c.courseId==='string'&&typeof c.title==='string'&&(c.credits===null||(Number.isFinite(c.credits)&&c.credits>=0))&&Array.isArray(c.crns)&&c.crns.every(crn=>typeof crn==='string')&&typeof c.hasMeetings==='boolean')};
      render();
    });
    const modal=document.createElement('div');modal.id='degree-elective-dialog';modal.className='degree-elective-dialog hidden';document.body.append(modal);
    document.addEventListener('click',event=>{
      const tag=event.target.closest('[data-degree-tag]');
      if(tag){const id=tag.dataset.degreeTag;searchTags.has(id)?searchTags.delete(id):searchTags.add(id);tag.setAttribute('aria-pressed',String(searchTags.has(id)));courseSearchOpen=true;renderCourseResults();return}
      if(profileOpen&&!event.target.closest('.dp-profile')){profileOpen=false;render();}
      else if(profileOpen&&event.target.closest('#dp-profile-menu [data-action]')){profileOpen=false;}
      const button=event.target.closest('[data-degree-action]');if(!button||button.disabled)return;
      const action=button.dataset.degreeAction,S=api();
      if(action==='live-details'){
        S.navigate('planner');document.dispatchEvent(new CustomEvent('syllo:open-semester-course',{detail:button.dataset.course}));
      }
      else if(action==='details'){
        const id=button.dataset.course,inCard=button.closest('[data-degree-course]');
        if(event.shiftKey&&inCard){event.preventDefault();toggleSelected(id);return}
        clearSelection();closeInspector();S.openCourse(id);
      }
      else if(action==='toggle-profile'){profileOpen=!profileOpen;render();if(profileOpen)document.querySelector('#dp-profile-menu [role=menuitem]')?.focus();else document.getElementById('dp-profile-button')?.focus();}
      else if(action==='toggle-inspector'){
        const open=!document.getElementById('dp-inspector').hidden;
        if(open)closeInspector();else{inspectorOpen=true;syncInspector();}
      }
      else if(action==='close-inspector'){closeInspector();document.querySelector('[data-degree-action="toggle-inspector"]')?.focus({preventScroll:true});}
      else if(action==='undo')S.undo();
      else if(action==='open-degree-ai')document.getElementById('ai-widget-launcher')?.click();
      else if(action==='redo')S.redo();
      else if(action==='stage-course'){inspectorOpen=true;const c=S.catalog[button.dataset.course];if(S.stageCourses([button.dataset.course]).length)S.showToast(`${c.code} staged`,'Drag it from the staging area into a semester.');}
      else if(action==='add-program'){inspectorOpen=true;courseSearchOpen=false;const p=S.programs[button.dataset.program],r=S.addProgram(button.dataset.program);courseSearchOpen=false;renderCourseResults();S.showToast(`${p.name} ${r.added?'added':'updated'}`,r.staged.length?`${r.staged.length} ${r.staged.length===1?'course':'courses'} staged: ${r.staged.map(id=>S.catalog[id].code).join(', ')}.`:'Every course is already in your plan.');}
      else if(action==='unstage'){S.change(`Remove ${S.catalog[button.dataset.course].code} from staging`,state=>{state.bucket=state.bucket.filter(id=>id!==button.dataset.course)});}
      else if(action==='move-selected')moveSelection(document.getElementById('dp-move-target').value);
      else if(action==='remove-selected')removeSelection();
      else if(action==='clear-selection')clearSelection();
      else if(action==='add-search-course')addSearchCourse(button.dataset.course);
      else if(action==='close-course-search'){courseSearchOpen=false;renderCourseResults();}
      else if(action==='toggle-view'){view=view==='full'?'focus':'full';enterView=true;clearSelection();render();
        // A long plan is wider than the screen: start it at the year being planned, not at the first one.
        const scroller=document.querySelector('.degree-calendar-scroll'),year=scroller?.querySelector('.dp-year:has(.is-in-progress,.is-upcoming)');
        if(year&&scroller.scrollWidth>scroller.clientWidth)scroller.scrollLeft=year.offsetLeft-scroller.clientWidth/3;}
      else if(action==='select-course')toggleSelected(button.dataset.course);
      else if(action==='add-to-term'){courseSearchTerm=button.dataset.term;render();document.getElementById('degree-course-query').focus();}
      else if(action==='edit-timeline')openTimeline();
      else if(action==='close-timeline')document.getElementById('dp-timeline-dialog').close();
      else if(action==='extend-timeline'){const id=L().nextRegularTerm(S.state.timeline.end);editTimeline({end:id},`Add ${L().parseTerm(id).label}`);}
      else if(action==='add-summer')editTimeline({summers:[...S.state.timeline.summers,button.dataset.term]},`Add ${L().parseTerm(button.dataset.term).label}`);
      else if(action==='remove-summer')editTimeline({summers:S.state.timeline.summers.filter(id=>id!==button.dataset.term)},`Remove ${termById(button.dataset.term).label}`);
      else if(action==='remove-last')editTimeline({end:S.terms.at(-2).id},`Remove ${S.terms.at(-1).label}`);
      else if(action==='confirm-timeline'){const {patch,label}=timelinePending;editTimeline(patch,label,true);}
      else if(action==='cancel-timeline'){timelinePending=null;renderTimelineDialog();}
      else if(action==='group'){activeGroup=button.dataset.group;document.querySelectorAll('.degree-group-tabs button').forEach(tab=>tab.setAttribute('aria-selected',String(tab.dataset.group===activeGroup)));renderGroup();}
      else if(action==='choose-elective')showPicker(button.dataset.slot);
      else if(action==='close-picker')closePicker();
      else if(action==='clear-elective')S.change('Remove elective',state=>{state.electives[button.dataset.slot]=null;});
      else if(action==='select-elective'){
        const slot=slotList().find(item=>item.id===pickerSlot),id=button.dataset.course;if(!slot)return;
        const reasons=electiveEligibility(id,slot);if(reasons.length){S.showToast('Choose another elective',reasons.join(' '));return;}
        const slotId=slot.id;closePicker();S.change('Choose elective',state=>{state.electives[slotId]=id;});S.showToast('Elective added',`${S.catalog[id].code} is in ${termById(slot.term).label}.`);
      }
      else if(action==='submit-review')submitReview();
      else if(action==='back-degree')S.navigate('requirements');
      else if(action==='approve')decide('approved');
      else if(action==='request-changes')decide('changes-requested');
      else if(action==='mark-feedback-read')S.change('Read advisor feedback',state=>{state.review.notifications.forEach(n=>{n.read=true;});});
    });
    document.addEventListener('change',event=>{
      if(event.target.id==='dp-timeline-start')editTimeline({start:event.target.value},'Change first semester');
      if(event.target.id==='dp-timeline-end')editTimeline({end:event.target.value},'Change expected graduation');
      if(event.target.dataset.timelineLeave){const id=event.target.dataset.timelineLeave,label=termById(id).label,leaves=api().state.timeline.leaves;editTimeline({leaves:event.target.checked?[...leaves,id]:leaves.filter(x=>x!==id)},event.target.checked?`Mark ${label} as leave`:`Return from leave in ${label}`);}
      if(event.target.id==='degree-course-term'){courseSearchTerm=event.target.value;renderCourseResults();}
      if(event.target.id==='advisor-feedback-course')reviewCourse=event.target.value;
    });
    document.addEventListener('input',event=>{
      if(event.target.id==='degree-course-query'){courseSearchQuery=event.target.value;courseSearchOpen=true;renderCourseResults();}
      if(event.target.id==='degree-elective-search'){pickerQuery=event.target.value;renderPickerResults();}
      if(event.target.id==='advisor-feedback-input')reviewDraft=event.target.value;
    });
    document.addEventListener('submit',event=>{if(event.target.id==='advisor-feedback-form')postFeedback(event);});
    document.addEventListener('focusin',event=>{if(event.target.id==='degree-course-query'){courseSearchOpen=true;renderCourseResults();}});
    document.addEventListener('pointerdown',event=>{if(courseSearchOpen&&!event.target.closest('.degree-course-search,#dp-inspector')){courseSearchOpen=false;renderCourseResults();}});
    // Marquee selection: drag a box over empty calendar or staging space.
    document.addEventListener('pointerdown',event=>{
      if(event.button!==0||!document.querySelector('[data-screen="requirements"].active'))return;
      const zone=event.target.closest('.degree-calendar-scroll,[data-degree-bucket]');
      if(!zone||event.target.closest('.degree-course,button,select,input,label,a,.degree-elective-slot'))return;
      marquee={x:event.clientX,y:event.clientY,base:new Set(event.shiftKey?selected:[]),active:false};
    });
    document.addEventListener('pointermove',event=>{
      if(!marquee)return;
      if(!marquee.active&&Math.hypot(event.clientX-marquee.x,event.clientY-marquee.y)<6)return;
      if(!marquee.active){marquee.active=true;document.body.classList.add('dp-marquee-active');let box=document.getElementById('dp-marquee');if(!box){box=document.createElement('div');box.id='dp-marquee';box.className='dp-marquee';box.setAttribute('aria-hidden','true');document.body.append(box)}}
      event.preventDefault();
      const rect=L().rectFromPoints(marquee.x,marquee.y,event.clientX,event.clientY),box=document.getElementById('dp-marquee');
      Object.assign(box.style,{left:`${rect.left}px`,top:`${rect.top}px`,width:`${rect.right-rect.left}px`,height:`${rect.bottom-rect.top}px`,display:'block'});
      const hits=[...document.querySelectorAll('[data-screen="requirements"] [data-degree-course]:not([data-degree-slot])')].filter(card=>L().rectsIntersect(rect,card.getBoundingClientRect())).map(card=>card.dataset.degreeCourse);
      setSelection([...marquee.base,...hits]);
    });
    document.addEventListener('pointerup',()=>{
      if(!marquee)return;
      const dragged=marquee.active;marquee=null;document.body.classList.remove('dp-marquee-active');
      const box=document.getElementById('dp-marquee');if(box)box.style.display='none';
      if(!dragged)clearSelection();
      else if(selected.size)api().showToast(`${selected.size} ${selected.size===1?'course':'courses'} selected`,'Drag one to move them all, or use the selection bar.');
    });
    document.addEventListener('dragstart',event=>{
      const card=event.target.closest('[data-degree-course][draggable="true"]');if(!card)return;
      if(event.target.closest('select')){event.preventDefault();return;}
      const fromBucket=card.dataset.degreeFrom==='bucket',source=termById(card.dataset.degreeFrom);
      if((!fromBucket&&(!source||source.past))||api().completed.has(card.dataset.degreeCourse)){event.preventDefault();return;}
      document.body.classList.add('degree-is-dragging');
      const id=card.dataset.degreeCourse,group=selected.has(id)&&selected.size>1?[...selected]:[id];
      event.dataTransfer.setData('application/syllo-degree',JSON.stringify({id,from:card.dataset.degreeFrom,ids:group,slot:card.dataset.degreeSlot||null}));event.dataTransfer.effectAllowed='move';
      document.querySelectorAll('[data-degree-course]').forEach(el=>{if(group.includes(el.dataset.degreeCourse))el.classList.add('is-dragging')});
    });
    document.addEventListener('dragend',()=>{document.body.classList.remove('degree-is-dragging');document.querySelectorAll('.dp-term.is-drop-target,.degree-course.is-dragging,[data-degree-bucket].is-drop-target').forEach(el=>el.classList.remove('is-drop-target','is-dragging'))});
    const dropZone=target=>target.closest('.dp-term.is-future,[data-degree-bucket]');
    document.addEventListener('dragover',event=>{const zone=dropZone(event.target);if(!zone||!Array.from(event.dataTransfer.types).includes('application/syllo-degree'))return;event.preventDefault();event.dataTransfer.dropEffect='move';zone.classList.add('is-drop-target');});
    document.addEventListener('dragleave',event=>{const zone=dropZone(event.target);if(zone&&!zone.contains(event.relatedTarget))zone.classList.remove('is-drop-target');});
    document.addEventListener('drop',event=>{
      const zone=event.target.closest('.dp-term,[data-degree-bucket]');if(!zone)return;const raw=event.dataTransfer.getData('application/syllo-degree');if(!raw)return;
      event.preventDefault();document.body.classList.remove('degree-is-dragging');zone.classList.remove('is-drop-target');
      if(zone.classList.contains('api-degree-term')){api().showToast('Use the live semester search','Sample degree courses cannot replace your live semester plan.');return;}
      if(zone.matches('.is-locked:not(.is-completed)')){api().showToast('Course stays in place',api().closedReason(termById(zone.dataset.degreeTerm)));return}
      if(zone.classList.contains('is-completed')){api().showToast('Completed semester is locked','Move this course into a future semester instead.');return}
      try{
        const data=JSON.parse(raw),to=zone.matches('[data-degree-bucket]')?'bucket':zone.dataset.degreeTerm,ids=Array.isArray(data.ids)?data.ids:[data.id];
        if(data.slot){if(to==='bucket'){api().showToast('Elective slots stay in their semester','Use Remove on the elective, or Change to pick another course.');return}moveCourse(data.id,data.from,to);return}
        if(ids.length===1&&data.from!=='bucket'&&to!=='bucket'){moveCourse(data.id,data.from,to);return}
        if(reportMove(api().moveCourses(ids,to),to))clearSelection();
      }catch{/* Ignore unrelated drag data. */}
    });
    document.addEventListener('keydown',event=>{
      const onDegree=!!document.querySelector('[data-screen="requirements"].active'),editing=event.target.closest?.('input,textarea,select,[contenteditable="true"]');
      if(onDegree&&profileOpen&&event.key==='Escape'){profileOpen=false;render();document.getElementById('dp-profile-button')?.focus();return}
      if(onDegree&&profileOpen&&['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();const items=[...document.querySelectorAll('#dp-profile-menu [role=menuitem]')],at=items.indexOf(document.activeElement);items[(at+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();return}
      if(onDegree&&selected.size&&event.key==='Escape'&&!pickerSlot){clearSelection();}
      if(onDegree&&selected.size&&!editing&&(event.key==='Delete'||event.key==='Backspace')){event.preventDefault();removeSelection();return}
      if(event.key==='Escape'&&courseSearchOpen){courseSearchOpen=false;renderCourseResults();}
      if(!pickerSlot)return;
      if(event.key==='Escape'){event.preventDefault();closePicker();}
      if(event.key==='Tab'){
        const focusable=[...document.querySelectorAll('#degree-elective-dialog button:not(:disabled),#degree-elective-dialog input')];
        const first=focusable[0],last=focusable[focusable.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
      }
    });
    Syllo.subscribe(()=>{render();renderAdvisor();});
    render();renderAdvisor();
  }
  window.SylloDegree={init,render,renderAdvisor};
})();
