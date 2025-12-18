const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'index.html')); });
app.get('/jogo', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'jogo.html')); });

// --- ESTADO ---
let fila1x1 = [];
let fila2x2 = [];
let partidas = {}; 
let jogadores = {}; 

io.on('connection', (socket) => {
    console.log(`>>> Conectou: ${socket.id}`);

    socket.on('entrar-fila', (dados) => {
        let { nick, modo } = dados;
        modo = (modo || "1x1").trim().toLowerCase();

        fila1x1 = fila1x1.filter(id => id !== socket.id);
        fila2x2 = fila2x2.filter(id => id !== socket.id);

        jogadores[socket.id] = {
            id: socket.id,
            nick: nick || `Player ${socket.id.substr(0,4)}`,
            modo: modo,
            partidaID: null,
            time: null,
            mao: []
        };

        if (modo === '2x2') {
            fila2x2.push(socket.id);
            if (fila2x2.length >= 4) criarPartida([fila2x2.shift(), fila2x2.shift(), fila2x2.shift(), fila2x2.shift()], '2x2');
        } else {
            fila1x1.push(socket.id);
            if (fila1x1.length >= 2) criarPartida([fila1x1.shift(), fila1x1.shift()], '1x1');
        }
    });

    socket.on('disconnect', () => {
        const p = jogadores[socket.id];
        if (p && p.partidaID && partidas[p.partidaID]) {
            io.to(p.partidaID).emit('oponente-saiu');
            delete partidas[p.partidaID];
        }
        delete jogadores[socket.id];
    });

    socket.on('jogar-carta', (dados) => { processarJogada(socket, dados); });
    socket.on('pedir-truco', () => { processarTruco(socket); });
    socket.on('responder-truco', (dados) => { processarRespostaTruco(socket, dados); });
    socket.on('enviar-mensagem', (t) => { 
        const p = jogadores[socket.id];
        if(p && p.partidaID) io.to(p.partidaID).emit('receber-mensagem', { id: socket.id, nick: p.nick, texto: t });
    });
});

function criarPartida(listaIds, modo) {
    const idPartida = 'partida_' + Date.now();
    listaIds.forEach((sid, i) => {
        const s = io.sockets.sockets.get(sid);
        if (s) {
            s.join(idPartida);
            jogadores[sid].partidaID = idPartida;
            jogadores[sid].time = (i % 2 === 0) ? 1 : 2;
        }
    });

    partidas[idPartida] = {
        id: idPartida,
        modo: modo,
        jogadores: listaIds,
        turnos: [...listaIds],
        indiceVez: 0,
        baralho: [],
        vira: null,
        valorMao: 1,
        placar: { 1: 0, 2: 0 },
        rodadasVencidas: { 1: 0, 2: 0, empates: 0 },
        cartasMesa: [],
        ultimoTimeAumentou: null, 
        trucoPendente: null,
        resolvendoRodada: false // TRAVA PARA EVITAR JOGADAS RAPIDAS
    };

    iniciarMao(partidas[idPartida]);
}

function iniciarMao(partida) {
    partida.baralho = criarBaralho();
    partida.valorMao = 1;
    partida.cartasMesa = [];
    partida.rodadasVencidas = { 1: 0, 2: 0, empates: 0 };
    partida.ultimoTimeAumentou = null; 
    partida.trucoPendente = null; 
    partida.resolvendoRodada = false;
    
    partida.vira = partida.baralho.pop();

    partida.jogadores.forEach(sid => {
        if (jogadores[sid]) {
            jogadores[sid].mao = [partida.baralho.pop(), partida.baralho.pop(), partida.baralho.pop()];
            io.to(sid).emit('receber-cartas', {
                mao: jogadores[sid].mao,
                vira: partida.vira,
                turno: (sid === partida.turnos[partida.indiceVez]),
                idDaVez: partida.turnos[partida.indiceVez],
                jogadoresMesa: partida.jogadores.map(id => ({ id: id, nick: jogadores[id].nick })),
                placar: partida.placar,
                valor: partida.valorMao,
                meuTime: jogadores[sid].time
            });
        }
    });
}

// --- JOGABILIDADE ---

function processarJogada(socket, dados) {
    const p = jogadores[socket.id];
    if (!p || !p.partidaID) return;
    const partida = partidas[p.partidaID];
    if (!partida) return;
    
    // BLOQUEIOS IMPORTANTES
    if (partida.resolvendoRodada) return; // Bloqueia jogada enquanto limpa a mesa
    if (partida.trucoPendente) return; // Bloqueia jogada durante pedido de truco
    if (partida.turnos[partida.indiceVez] !== socket.id) return; // Não é a vez

    partida.cartasMesa.push({
        idJogador: socket.id,
        nick: p.nick,
        carta: dados.carta,
        ehCoberta: dados.coberta,
        time: p.time
    });

    // Avança a vez
    partida.indiceVez = (partida.indiceVez + 1) % partida.turnos.length;

    io.to(p.partidaID).emit('oponente-jogou', {
        idJogador: socket.id,
        nick: p.nick,
        carta: dados.carta,
        ehCoberta: dados.coberta,
        forca: dados.coberta ? -1 : 0 
    });
    
    // Se todos jogaram, resolve. Se não, atualiza vez.
    if (partida.cartasMesa.length === partida.turnos.length) {
        resolverRodada(partida);
    } else {
        io.to(p.partidaID).emit('atualizar-status', { idDaVez: partida.turnos[partida.indiceVez] });
    }
}

function resolverRodada(partida) {
    // ATIVA O BLOQUEIO: Ninguém joga até terminar a animação
    partida.resolvendoRodada = true;

    let maiorForca = -1;
    let vencedorTime = null; 
    let vencedorId = null;
    const manilha = obterManilha(partida.vira.valor);

    partida.cartasMesa.forEach(jogada => {
        if (jogada.ehCoberta) return;
        const forca = calcularForca(jogada.carta, manilha);
        if (forca > maiorForca) {
            maiorForca = forca;
            vencedorTime = jogada.time;
            vencedorId = jogada.idJogador;
        } else if (forca === maiorForca) {
            vencedorTime = 'empate';
            vencedorId = null; 
        }
    });

    if (vencedorTime !== 'empate') {
        partida.rodadasVencidas[vencedorTime]++;
        if (vencedorId) partida.indiceVez = partida.turnos.indexOf(vencedorId);
    } else {
        partida.rodadasVencidas.empates++;
        // No empate, quem começou a rodada (mão) geralmente leva vantagem ou mantem vez, 
        // simplificado aqui mantendo o indice atual ou ajustando conforme regra específica.
    }

    io.to(partida.id).emit('resultado-vaza', { vencedorTime: vencedorTime });

    // DELAY DE 2 SEGUNDOS PARA LIMPEZA DA MESA
    setTimeout(() => {
        if (!partidas[partida.id]) return;
        
        partida.cartasMesa = [];
        const r1 = partida.rodadasVencidas[1];
        const r2 = partida.rodadasVencidas[2];
        const empates = partida.rodadasVencidas.empates;
        let campeao = null;

        // Regra Melhor de 3
        if (r1 === 2) campeao = 1;
        else if (r2 === 2) campeao = 2;
        else if (empates > 0) {
            if (r1 > 0 && r1 > r2) campeao = 1;
            else if (r2 > 0 && r2 > r1) campeao = 2;
            else if (r1 + r2 + empates >= 3) { iniciarMao(partida); return; } // Tudo empatado
        }
        else if (r1 + r2 === 3) { iniciarMao(partida); return; }

        if (campeao) {
            encerrarMao(partida, campeao);
        } else {
            // LIBERA O BLOQUEIO
            partida.resolvendoRodada = false;
            io.to(partida.id).emit('atualizar-status', { idDaVez: partida.turnos[partida.indiceVez] });
        }
    }, 2000);
}

function encerrarMao(partida, timeVencedor) {
    partida.placar[timeVencedor] += partida.valorMao;
    partida.turnos.push(partida.turnos.shift()); // Roda quem começa
    partida.indiceVez = 0; 

    if (partida.placar[timeVencedor] >= 12) {
        io.to(partida.id).emit('fim-jogo', { timeCampeao: timeVencedor });
        delete partidas[partida.id]; 
    } else {
        iniciarMao(partida);
    }
}

// --- LÓGICA DE TRUCO ---

function calcularProximoValor(v) {
    if (v === 1) return 3;
    if (v === 3) return 6;
    if (v === 6) return 9;
    return 12;
}

function processarTruco(socket) {
    const p = jogadores[socket.id];
    if (!p || !p.partidaID) return;
    const partida = partidas[p.partidaID];
    
    // Regras de bloqueio de pedido
    if (partida.trucoPendente) return; // Já tem um pedido na mesa
    if (partida.resolvendoRodada) return; // Não pode pedir truco no intervalo de rodadas
    if (partida.ultimoTimeAumentou === p.time) return; // Não pode pedir em cima do seu próprio aumento
    if (partida.valorMao >= 12) return;

    partida.trucoPendente = {
        solicitante: p.time,
        valorProposto: calcularProximoValor(partida.valorMao)
    };

    io.to(p.partidaID).emit('receber-truco', { 
        timeSolicitante: p.time, 
        valorProposto: partida.trucoPendente.valorProposto,
        valorAtual: partida.valorMao
    });
    
    io.to(p.partidaID).emit('aguardando-truco', { solicitante: p.time });
}

function processarRespostaTruco(socket, dados) {
    const p = jogadores[socket.id];
    if (!p || !p.partidaID) return;
    const partida = partidas[p.partidaID];

    if (!partida.trucoPendente) return;
    // Verifica se quem está respondendo é do time oposto ao solicitante
    if (p.time === partida.trucoPendente.solicitante) return;

    if (dados.acao === 'aceitar') {
        partida.valorMao = partida.trucoPendente.valorProposto;
        // O time que pediu o aumento agora "possui" o aumento. O outro time pode pedir 6.
        partida.ultimoTimeAumentou = partida.trucoPendente.solicitante; 
        partida.trucoPendente = null;

        io.to(p.partidaID).emit('truco-atualizado', { 
            valor: partida.valorMao, 
            ultimoTimeAumentou: partida.ultimoTimeAumentou 
        });
        
        // Destrava o jogo
        io.to(p.partidaID).emit('atualizar-status', { idDaVez: partida.turnos[partida.indiceVez] });
    
    } else if (dados.acao === 'aumentar') {
        const valorAtual = partida.trucoPendente.valorProposto;
        const novoValor = calcularProximoValor(valorAtual);
        
        if (novoValor > 12) return;

        // Inverte quem está pedindo
        partida.trucoPendente = {
            solicitante: p.time,
            valorProposto: novoValor
        };

        io.to(p.partidaID).emit('receber-truco', { 
            timeSolicitante: p.time, 
            valorProposto: novoValor,
            valorAtual: valorAtual
        });
        io.to(p.partidaID).emit('aguardando-truco', { solicitante: p.time });

    } else if (dados.acao === 'correr') {
        // Regra: Quem corre perde o valor que estava valendo ANTES do pedido atual.
        // Se jogo vale 1 e pedem Truco(3) -> Correr = inimigo ganha 1.
        // Se jogo vale 3 e pedem Seis(6) -> Correr = inimigo ganha 3.
        const timeVencedor = partida.trucoPendente.solicitante;
        partida.trucoPendente = null;
        
        // Chama encerrarMao, que já soma partida.valorMao ao vencedor
        encerrarMao(partida, timeVencedor);
    }
}

// --- UTILITÁRIOS ---
const naipes = ['♦', '♠', '♥', '♣'];
const valores = ['4', '5', '6', '7', 'Q', 'J', 'K', 'A', '2', '3'];

function criarBaralho() {
    let b = [];
    for (let n of naipes) for (let v of valores) b.push({ naipe: n, valor: v });
    return b.sort(() => Math.random() - 0.5);
}
function obterManilha(v) { return valores[(valores.indexOf(v) + 1) % valores.length]; }
function calcularForca(c, m) {
    if (c.valor === m) return 100 + { '♣': 4, '♥': 3, '♠': 2, '♦': 1 }[c.naipe];
    return valores.indexOf(c.valor);
}

const PORT = 3000;
server.listen(PORT, () => console.log(`Servidor na porta ${PORT}`));