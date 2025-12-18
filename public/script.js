const socket = io();

// Elementos
const maoJogadorDiv = document.getElementById('mao-jogador');
const mesaJogoDiv = document.getElementById('mesa-jogo');
const centroMesaDiv = document.getElementById('cartas-jogadas');
const viraDiv = document.getElementById('area-vira');
const statusDiv = document.getElementById('status-jogo');
const btnTruco = document.getElementById('btn-truco');
const modalTruco = document.getElementById('modal-truco');
const btnAumentarModal = document.getElementById('btn-aumentar');
const tituloModal = document.getElementById('titulo-modal');
const nickLabel = document.getElementById('nick-jogador');
const valorMaoDiv = document.getElementById('valor-mao');
// Chat
const chatContainer = document.getElementById('chat-container');
const chatInput = document.getElementById('chat-input');
const chatMsgs = document.getElementById('chat-mensagens');
const chatForm = document.getElementById('chat-form');
const notifBadge = document.getElementById('chat-notificacao');

// Estado Local
let minhasCartas = [];
let meuTurno = false;
let valorManilha = null;
let valorAtualMao = 1;
let meuTime = 1;
let meuIdSocket = null;
let ultimoTimeAumentouLocal = null; // Controle de alternância
let jogandoCarta = false;
let cooldownTurno = false;
let chatAberto = false;
let trucoEmAndamento = false;
let listaJogadoresRotacionada = [];

let nick = sessionStorage.getItem('trucoNick') || localStorage.getItem('trucoNick') || "Jogador";
let modo = sessionStorage.getItem('trucoModo') || localStorage.getItem('trucoModo') || "1x1";

if (nickLabel) nickLabel.innerText = `${nick} (${modo})`;

socket.on('connect', () => {
    meuIdSocket = socket.id;
    statusDiv.innerText = `Buscando partida ${modo}...`;
    socket.emit('entrar-fila', { nick: nick, modo: modo });
});

// --- RECEBER CARTAS ---
socket.on('receber-cartas', (dados) => {
    statusDiv.innerText = "Nova mão!";
    centroMesaDiv.innerHTML = '';
    if (viraDiv) viraDiv.classList.remove('afastado');

    minhasCartas = dados.mao || [];
    meuTurno = dados.turno;
    meuTime = dados.meuTime || 1;
    valorAtualMao = parseInt(dados.valor) || 1;
    ultimoTimeAumentouLocal = null; // Reset na nova mão
    trucoEmAndamento = false;

    if (dados.vira) {
        valorManilha = definirManilha(dados.vira.valor);
        renderizarVira(dados.vira);
    }

    jogandoCarta = false;
    cooldownTurno = true; // Pequeno delay inicial

    const placar = dados.placar || { 1: 0, 2: 0 };
    const pNos = document.getElementById('placar-nos');
    const pEles = document.getElementById('placar-eles');
    if (pNos) pNos.innerText = placar[meuTime] || 0;
    if (pEles) pEles.innerText = placar[(meuTime === 1 ? 2 : 1)] || 0;
    
    atualizarVisualValorMao();
    renderizarMinhaMao(); 
    montarMesa(dados.jogadoresMesa);
    
    modalTruco.style.display = 'none';

    setTimeout(() => {
        cooldownTurno = false;
        atualizarIndicadorVez(dados.idDaVez, false);
    }, 1500);
});

// --- MESA ---
function montarMesa(listaOriginal) {
    if (!listaOriginal) return;
    document.querySelectorAll('.slot-jogador').forEach(el => el.remove());
    const meuIndex = listaOriginal.findIndex(p => p.id === meuIdSocket);
    
    if (meuIndex !== -1) {
        listaJogadoresRotacionada = [...listaOriginal.slice(meuIndex), ...listaOriginal.slice(0, meuIndex)];
    } else {
        listaJogadoresRotacionada = listaOriginal;
    }
    mesaJogoDiv.className = `layout-${listaOriginal.length}`;
    
    listaJogadoresRotacionada.forEach((p, index) => {
        if (index === 0) return; // Eu sou o 0, não rendeniza slot
        const div = document.createElement('div');
        div.className = `slot-jogador pos-${index}`;
        div.id = `player-slot-${p.id}`;
        div.innerHTML = `<div class="avatar">${p.nick.charAt(0)}</div><div class="nome-player">${p.nick}</div>`;
        mesaJogoDiv.appendChild(div);
    });
}

// --- JOGAR ---
socket.on('oponente-jogou', (dados) => {
    if (dados.idJogador === meuIdSocket) return;
    adicionarCartaNaMesa(dados.carta, dados.nick, dados.ehCoberta, dados.forca);
});

function jogar(index) {
    if (!meuTurno || jogandoCarta || cooldownTurno || trucoEmAndamento) return;
    
    jogandoCarta = true; 
    cooldownTurno = true; // Trava local imediata
    const carta = minhasCartas[index];
    const divCarta = maoJogadorDiv.children[index];
    const vaiCobrir = divCarta && divCarta.classList.contains('virada');

    minhasCartas.splice(index, 1);
    let forca = vaiCobrir ? -1 : obterForcaVisual(carta, valorManilha.valor);
    
    adicionarCartaNaMesa(carta, nick, vaiCobrir, forca);
    renderizarMinhaMao();
    meuTurno = false;
    
    socket.emit('jogar-carta', { carta: carta, coberta: vaiCobrir });
    
    // Libera a flag apenas depois de um tempo, mas o turno só volta via socket
    setTimeout(() => { jogandoCarta = false; }, 500);
}

function adicionarCartaNaMesa(carta, nome, coberta, forca) {
    let div;
    if (coberta) {
        div = document.createElement('div');
        div.className = 'carta-mesa virada';
    } else {
        div = criarCartaHTML(carta);
        div.classList.add('carta-mesa');
    }
    div.setAttribute('data-nick', nome);
    div.setAttribute('data-forca', coberta ? -1 : forca);
    centroMesaDiv.appendChild(div);
    recalcularVisualMesa();
}

function recalcularVisualMesa() {
    const cartas = Array.from(centroMesaDiv.querySelectorAll('.carta-mesa'));
    if (cartas.length === 0) return;
    const espacamento = 60; // um pouco mais junto
    const inicioX = -((cartas.length - 1) * espacamento) / 2;
    cartas.forEach((div, index) => {
        const forca = parseInt(div.getAttribute('data-forca') || 0);
        div.style.zIndex = (forca === -1) ? index : 10 + index;
        let rot = div.style.getPropertyValue('--rotacao-random');
        if (!rot) {
            rot = (Math.random() * 20 - 10).toFixed(1) + 'deg';
            div.style.setProperty('--rotacao-random', rot);
        }
        div.style.setProperty('--tx', `${inicioX + (index * espacamento)}px`);
    });
}

// --- RENDERIZAR MÃO ---
function renderizarMinhaMao() {
    maoJogadorDiv.innerHTML = '';
    const interativo = meuTurno && !cooldownTurno && !trucoEmAndamento;
    const podeCobrir = (minhasCartas.length < 3);

    minhasCartas.forEach((carta, idx) => {
        const div = criarCartaHTML(carta);
        if (interativo) {
            div.onclick = () => jogar(idx);
            div.classList.add('minha-vez');
            if (podeCobrir) {
                div.oncontextmenu = (e) => {
                    e.preventDefault();
                    if(div.classList.contains('virada')) div.classList.remove('virada');
                    else {
                        Array.from(maoJogadorDiv.children).forEach(c => c.classList.remove('virada'));
                        div.classList.add('virada');
                    }
                };
            }
        } else {
            div.classList.add('bloqueada');
        }
        maoJogadorDiv.appendChild(div);
    });
    atualizarBotaoTrucoPrincipal();
}

function atualizarBotaoTrucoPrincipal() {
    if (!btnTruco) return;
    
    const v = parseInt(valorAtualMao);
    let texto = "TRUCO";
    if (v === 3) texto = "PEDIR SEIS";
    if (v === 6) texto = "PEDIR NOVE";
    if (v === 9) texto = "PEDIR DOZE";
    if (v >= 12) texto = "MÁXIMO";

    btnTruco.innerText = texto;

    let bloqueado = false;
    // Se não for minha vez, não posso pedir (opcional, regra comum)
    if (!meuTurno) bloqueado = true; 
    // Se está em cooldown ou resolvendo truco
    if (cooldownTurno || trucoEmAndamento) bloqueado = true;
    // Se já vale 12
    if (v >= 12) bloqueado = true;
    
    // LÓGICA DE ALTERNÂNCIA:
    // Se valor > 1 e meu time foi o último a aumentar, eu não posso aumentar de novo
    if (v > 1 && ultimoTimeAumentouLocal === meuTime) {
        bloqueado = true;
        btnTruco.title = "Aguarde o oponente aumentar";
    } else {
        btnTruco.title = "";
    }

    btnTruco.disabled = bloqueado;
    btnTruco.style.opacity = bloqueado ? "0.5" : "1";
}

// --- TRUCO ---

function getProximoValor(v) {
    v = parseInt(v);
    if (v === 1) return 3;
    if (v === 3) return 6;
    if (v === 6) return 9;
    return 12;
}
function getNomeValor(v) {
    v = parseInt(v);
    if (v === 3) return "TRUCO";
    if (v === 6) return "SEIS";
    if (v === 9) return "NOVE";
    if (v === 12) return "DOZE";
    return "";
}

// Enviar Pedido
if (btnTruco) {
    btnTruco.onclick = () => {
        if (!btnTruco.disabled) {
            socket.emit('pedir-truco');
            trucoEmAndamento = true; 
            renderizarMinhaMao();
        }
    };
}

// Receber Pedido
socket.on('receber-truco', (dados) => {
    trucoEmAndamento = true;

    // Se fui eu/meu time que pediu, apenas aguardo
    if (dados.timeSolicitante === meuTime) {
        statusDiv.innerText = "Aguardando resposta...";
        statusDiv.style.color = "orange";
        renderizarMinhaMao();
        return; 
    }

    // Sou o ALVO -> Abro Modal
    const valorProposto = parseInt(dados.valorProposto);
    if (tituloModal) tituloModal.innerText = "PEDIRAM " + getNomeValor(valorProposto) + "!";
    
    // Configura botão de aumentar do MODAL
    const proximoDoProposto = getProximoValor(valorProposto);
    
    if (btnAumentarModal) {
        if (valorProposto >= 12) {
            btnAumentarModal.style.display = 'none';
        } else {
            btnAumentarModal.style.display = 'inline-block';
            btnAumentarModal.innerText = "PEDIR " + getNomeValor(proximoDoProposto);
            // Corrige o onclick para enviar 'aumentar' corretamente
            btnAumentarModal.onclick = function() { responderTruco('aumentar'); };
        }
    }

    modalTruco.style.display = 'flex';
    renderizarMinhaMao(); 
});

socket.on('aguardando-truco', (dados) => {
    trucoEmAndamento = true;
    if (dados.solicitante === meuTime) {
        statusDiv.innerText = "Esperando resposta...";
        statusDiv.style.color = "orange";
    } else {
        statusDiv.innerText = "Oponente decidindo...";
        statusDiv.style.color = "#e74c3c";
    }
    renderizarMinhaMao();
});

// Ações do Modal (vinculadas no HTML ou JS)
window.responderTruco = function(acao) {
    modalTruco.style.display = 'none';
    socket.emit('responder-truco', { acao: acao });
};

socket.on('truco-atualizado', (dados) => {
    valorAtualMao = parseInt(dados.valor);
    ultimoTimeAumentouLocal = dados.ultimoTimeAumentou; // Atualiza quem tem a "posse" do grito
    trucoEmAndamento = false;
    
    atualizarVisualValorMao();
    modalTruco.style.display = 'none';
    statusDiv.innerText = "";
    
    renderizarMinhaMao(); 
});

function atualizarVisualValorMao() {
    if (valorMaoDiv) valorMaoDiv.innerText = "Valor: " + valorAtualMao;
}

// --- FIM DE RODADA/JOGO ---
socket.on('resultado-vaza', (dados) => {
    let msg = (dados.vencedorTime === 'empate') ? "Empatou a rodada!" : 
              (dados.vencedorTime === meuTime) ? "Ganhamos a rodada!" : "Perdemos a rodada!";
    
    statusDiv.innerText = msg;
    
    // Bloqueia interações durante a limpeza (2s)
    cooldownTurno = true;
    renderizarMinhaMao();
    
    setTimeout(() => { 
        // Só limpa visualmente após o delay do servidor
        centroMesaDiv.innerHTML = ''; 
        if (viraDiv) viraDiv.classList.remove('afastado');
        // cooldownTurno será removido pelo 'atualizar-status' que vem em seguida
    }, 1900);
});

socket.on('fim-jogo', (dados) => {
    alert((dados.timeCampeao === meuTime) ? "PARABÉNS! VITÓRIA!" : "DERROTA! Tente novamente.");
    window.location.href = '/';
});

socket.on('oponente-saiu', () => {
    alert("Oponente desconectou. Vitória W.O.");
    window.location.href = '/';
});

socket.on('atualizar-status', (dados) => {
    if (dados.idDaVez) atualizarIndicadorVez(dados.idDaVez);
});

function atualizarIndicadorVez(idDaVez, usarTimer = true) {
    document.querySelectorAll('.slot-jogador').forEach(el => el.classList.remove('turno-ativo'));
    const divSlot = document.getElementById(`player-slot-${idDaVez}`);
    if (divSlot) divSlot.classList.add('turno-ativo');

    // Libera a trava de limpeza de mesa
    cooldownTurno = false;
    
    if (idDaVez === meuIdSocket) {
        meuTurno = true;
        statusDiv.innerText = "SUA VEZ!";
        statusDiv.style.color = "#2ecc71";
    } else {
        meuTurno = false;
        const player = listaJogadoresRotacionada.find(p => p.id === idDaVez);
        statusDiv.innerText = `Vez de: ${player ? player.nick : "Oponente"}`;
        statusDiv.style.color = "#f1c40f";
    }
    renderizarMinhaMao();
}

// --- AUXILIARES CARTAS/CHAT ---
const ordem = ['4', '5', '6', '7', 'Q', 'J', 'K', 'A', '2', '3'];
function definirManilha(v) { if (!v) return '4'; return ordem[(ordem.indexOf(v) + 1) % ordem.length]; }
function obterForcaVisual(c, m) { if (!c) return -1; if (c.valor === m) return 100 + {'♦':1,'♠':2,'♥':3,'♣':4}[c.naipe]; return ordem.indexOf(c.valor); }

function criarCartaHTML(carta) {
    const div = document.createElement('div');
    if (!carta) return div;
    div.className = `carta ${(carta.valor === valorManilha) ? 'manilha' : ''} ${['♥','♦'].includes(carta.naipe) ? 'vermelho' : 'preto'}`;
    div.innerHTML = `<span class="naipe-mini top-left">${carta.naipe}</span><span>${carta.valor}</span><span class="naipe-mini bottom-right">${carta.naipe}</span>`;
    return div;
}
function renderizarVira(c) { if (!viraDiv) return; viraDiv.innerHTML = ''; if (c) viraDiv.appendChild(criarCartaHTML(c)); }

// Chat
function toggleChat() {
    chatAberto = !chatAberto;
    chatContainer.classList.toggle('chat-hidden', !chatAberto);
    if(chatAberto) { notifBadge.style.display = 'none'; setTimeout(()=>chatInput.focus(),100); }
}
if (chatForm) chatForm.onsubmit = (e) => {
    e.preventDefault();
    const t = chatInput.value.trim();
    if (t) { socket.emit('enviar-mensagem', t); chatInput.value = ''; }
};
socket.on('receber-mensagem', (d) => {
    const div = document.createElement('div');
    const ehEu = (d.id === meuIdSocket);
    div.className = `msg ${ehEu ? 'minha' : 'oponente'}`;
    div.innerHTML = `${ehEu?'':`<small>${d.nick}</small><br>`}${d.texto}`;
    chatMsgs.appendChild(div);
    chatMsgs.scrollTop = chatMsgs.scrollHeight;
    if (!chatAberto && !ehEu) notifBadge.style.display = 'block';
});