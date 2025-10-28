// ===== IMPORTS =====
import { 
  initializeApp 
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import { 
  getAuth, onAuthStateChanged, signOut, updatePassword
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";
import { 
  getFirestore, collection, addDoc, getDocs, getDoc, doc, query, where, orderBy, limit, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";
import { 
  getStorage, ref, uploadBytes, getDownloadURL, deleteObject
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-storage.js";
import { firebaseConfig } from "./firebaseConfig.js";

// ===== INIT =====
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

// ===== UTIL =====
const $ = id => document.getElementById(id);
const fmtBRL = n => (Number(n)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const formatDateBR = ts => ts instanceof Date ? ts.toLocaleDateString('pt-BR') : ts?.toDate ? ts.toDate().toLocaleDateString('pt-BR') : new Date(ts).toLocaleDateString('pt-BR');

// ===== GLOBALS =====
let CURRENT_USER = null;
let CURRENT_USER_DATA = null;
let IS_ADMIN = false;

// Pós-Conferência Elements
const posModal = $('posModal');
const posTexto = $('posTexto');
const btnSalvarPos = $('btnSalvarPos');
const btnFecharPos = $('btnFecharPos');
const btnVerImagem = $('btnVerImagem');
const btnExcluirImagem = $('btnExcluirImagem');
const posImagemInput = $('posImagemInput');
const btnAnexarImagem = $('btnAnexarImagem');
let posCurrent = { id:null, matricula:null };

// ===== AUTH STATE =====
onAuthStateChanged(auth, async user=>{
  if(!user){ alert('Usuário não autenticado.'); return; }
  CURRENT_USER = user;
  const udoc = await getDoc(doc(db,'usuarios', user.uid));
  CURRENT_USER_DATA = udoc.exists() ? udoc.data() : { matricula:(user.email||"").split("@")[0], nome:"" };
  IS_ADMIN = !!CURRENT_USER_DATA.isAdmin;

  // Mostrar botões
  $('btnLogout').style.display='inline-block';
  $('btnAlterarSenha').style.display='inline-block';
  document.querySelectorAll('.admin-only').forEach(el=>el.style.display = IS_ADMIN ? 'block':'none');
  document.querySelectorAll('.user-only').forEach(el=>el.style.display = IS_ADMIN ? 'none':'block');

  await popularSelects();
  await carregarRelatoriosDefault();

  // Botões
  $('btnLogout').onclick = async ()=>{ await signOut(auth); window.location.reload(); };
  $('btnAlterarSenha').onclick = async ()=>{
    const nova = prompt('Nova senha:'); if(!nova) return;
    try{ await updatePassword(auth.currentUser,nova); alert('Senha alterada.'); }catch(e){ alert(e.message); }
  };
  $('btnSalvarRelatorio')?.addEventListener('click', ()=>salvarRelatorio());
  $('btnCarregarResumo')?.addEventListener('click', mostrarResumoRecebedor);
});

// ===== POPULAR SELECTS =====
async function popularSelects(){
  if(!IS_ADMIN) return;
  const snap = await getDocs(collection(db,'usuarios'));
  const users = snap.docs.map(d=>d.data()).sort((a,b)=> (a.matricula||'').localeCompare(b.matricula||''));
  const options = users.map(u=> `<option value="${u.matricula}">${u.matricula} - ${u.nome||''}</option>`).join('');
  $('matriculaForm').innerHTML = options;
  $('filtroMatricula') && ($('filtroMatricula').innerHTML = '<option value="">Selecione...</option>'+options);
  $('selectMatriculaResumo') && ($('selectMatriculaResumo').innerHTML = '<option value="">Selecione...</option>'+options);
}

// ===== RELATÓRIOS =====
async function carregarRelatoriosDefault(){
  const lista = $('listaRelatorios');
  lista.innerHTML='';
  let q;
  if(IS_ADMIN){
    q = query(collection(db,'relatorios'), orderBy('createdAt','desc'), limit(20));
  }else{
    q = query(collection(db,'relatorios'), where('matricula','==',CURRENT_USER_DATA.matricula), orderBy('createdAt','desc'), limit(15));
  }
  const snap = await getDocs(q);
  renderRelatorios(snap.docs.map(d=>({id:d.id, ...d.data()})));
}

function renderRelatorios(rows){
  const lista = $('listaRelatorios'); lista.innerHTML='';
  rows.forEach(r=>{
    const sobra = Number(r.valorDinheiro||0)-Number(r.valorFolha||0);
    const item = document.createElement('div'); item.className='item';
    item.innerHTML = `
      <div class="item-header">
        <div class="item-title">${formatDateBR(r.dataCaixa)} — Matrícula ${r.matricula} ${r.posEditado?'⚠️ verificar pós conferência':''}</div>
        <div class="controls">
          <button class="btn outline btnToggle">Esconder/Exibir</button>
          <button class="btn outline btnPos">Pós Conferência</button>
          ${IS_ADMIN?'<button class="btn outline btnEdit">Editar</button>':''}
          ${IS_ADMIN?'<button class="btn danger btnDelete">Excluir</button>':''}
        </div>
      </div>
      <div class="item-body collapsed">
        <div class="field"><div>Valor Folha</div><div>${fmtBRL(r.valorFolha)}</div></div>
        <div class="field"><div>Valor Dinheiro</div><div>${fmtBRL(r.valorDinheiro)}</div></div>
        <div class="field"><div>Sobra/Falta</div><div>${fmtBRL(sobra)}</div></div>
        <div class="field"><div>Observação</div><div>${(r.observacao||'').replace(/[<>&]/g,'')}</div></div>
      </div>
    `;
    lista.appendChild(item);

    const body = item.querySelector('.item-body');
    item.querySelector('.btnToggle').onclick = ()=>body.classList.toggle('collapsed');
    item.querySelector('.btnPos').onclick = ()=>abrirPosConferencia(r.id,r.matricula,IS_ADMIN);
    item.querySelector('.btnEdit')?.addEventListener('click', ()=>editarRelatorio(r.id,r));
    item.querySelector('.btnDelete')?.addEventListener('click', ()=>excluirRelatorio(r.id));
  });
}

// ===== CRUD =====
async function salvarRelatorio(){
  if(!IS_ADMIN) return alert('Somente admins!');
  const matricula = $('matriculaForm').value;
  const data = $('dataCaixa').value;
  const vf = Number($('valorFolha').value||0);
  const vd = Number($('valorDinheiro').value||0);
  if(!matricula||!data) return alert('Preencha matrícula e data');
  try{
    await addDoc(collection(db,'relatorios'),{
      matricula, dataCaixa:data, valorFolha:vf, valorDinheiro:vd, sobraFalta:vd-vf,
      criadoPor:CURRENT_USER.uid, createdAt:serverTimestamp(), posEditado:false
    });
    alert('Relatório salvo!');
    await carregarRelatoriosDefault();
  }catch(e){ alert(e.message); console.error(e); }
}

async function editarRelatorio(id,r){
  const vf = Number(prompt('Novo valor Folha',r.valorFolha)||r.valorFolha);
  const vd = Number(prompt('Novo valor Dinheiro',r.valorDinheiro)||r.valorDinheiro);
  await updateDoc(doc(db,'relatorios',id), {valorFolha:vf, valorDinheiro:vd, sobraFalta:vd-vf});
  alert('Atualizado!'); await carregarRelatoriosDefault();
}

async function excluirRelatorio(id){
  if(!confirm('Excluir relatório?')) return;
  await deleteDoc(doc(db,'relatorios',id));
  alert('Excluído!'); await carregarRelatoriosDefault();
}

// ===== Pós-Conferência =====
function abrirPosConferencia(id, matricula, isAdmin){
  posCurrent = {id, matricula};
  if(posModal.showModal) posModal.showModal(); else posModal.style.display='flex';
  btnSalvarPos.hidden = !isAdmin;
  btnAnexarImagem.hidden = !isAdmin;
  btnExcluirImagem.hidden = !isAdmin;

  getDoc(doc(db,'relatorios',id)).then(d=>{ if(d.exists()) posTexto.value = d.data().posTexto||''; });
}

btnSalvarPos.onclick = async ()=>{
  const txt = posTexto.value.trim();
  if(!txt){ alert('Digite um texto'); return; }
  try{
    await updateDoc(doc(db,'relatorios',posCurrent.id),{posTexto:txt,posEditado:true});
    alert('Pós-Conferência salva.');
    posModal.close();
    await carregarRelatoriosDefault();
  }catch(e){ alert(e.message); }
};

btnFecharPos.onclick = ()=>posModal.close();

// ===== Resumo Recebedor =====
async function mostrarResumoRecebedor(){
  const matricula = $('selectMatriculaResumo').value;
  if(!matricula) return alert('Selecione matrícula');
  const mesInput = $('mesResumo').value;
  if(!mesInput) return alert('Selecione mês');

  const [year, month] = mesInput.split('-').map(Number);
  const start = new Date(year, month-1,1);
  const end = new Date(year, month,0,23,59,59,999);

  const q = query(collection(db,'relatorios'), where('matricula','==',matricula), orderBy('dataCaixa','desc'));
  const snap = await getDocs(q);

  let totalFolha=0, saldo=0, detalhesPos=[], detalhesNeg=[];
  snap.forEach(d=>{
    const r = d.data();
    let dt = r.dataCaixa;
    if(typeof dt === 'string'){ const [y,m,d] = dt.split('-'); dt=new Date(`${y}-${m}-${d}`); }
    if(dt>=start && dt<=end){
      const vf = Number(r.valorFolha||0), vd=Number(r.valorDinheiro||0);
      totalFolha += vf;
      const diff = vd-vf;
      saldo += diff;
      (diff>=0?detalhesPos:detalhesNeg).push(`${formatDateBR(r.dataCaixa)}: ${fmtBRL(diff)}`);
    }
  });

  $('resumoContent').innerHTML=`
    <div class="card"><b>Valor geral recebido (mês):</b> ${fmtBRL(totalFolha)}</div>
    <div class="card"><b>Saldo do mês:</b> ${fmtBRL(saldo)} (${saldo>=0?'Positivo':'Negativo'})</div>
    <div class="card"><details><summary>Dias com sobra</summary>${detalhesPos.join('<br>')||'-'}</details></div>
    <div class="card"><details><summary>Dias com falta</summary>${detalhesNeg.join('<br>')||'-'}</details></div>
  `;
  $('resumoContent').style.display='block';
}
