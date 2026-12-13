const RWOLF_DEFAULT_MACROS = {
  anydesk: { category: 'ACESSO / SUPORTE REMOTO', text: 'Olá! Para que eu possa realizar as configurações necessárias, poderia me enviar o código de acesso do seu AnyDesk, por gentileza?' },
  anydesk2: { category: 'ACESSO / SUPORTE REMOTO', text: 'Vou precisar acessar o computador para realizar essa configuração. Poderia abrir o AnyDesk e me informar o código que aparece na tela?' },
  acesso: { category: 'ACESSO / SUPORTE REMOTO', text: 'Para prosseguirmos com a configuração, preciso realizar um acesso remoto ao computador. Assim consigo verificar e configurar tudo certinho para você.' },

  impressora: { category: 'IMPRESSORA', text: 'Vamos realizar a configuração da sua impressora. Preciso que ela esteja ligada, conectada ao computador e com papel disponível para realizarmos um teste.' },
  testimp: { category: 'IMPRESSORA', text: 'A configuração foi realizada. Agora vou fazer uma impressão de teste para confirmar se a comunicação com a impressora está funcionando corretamente.' },
  impok: { category: 'IMPRESSORA', text: 'Impressora configurada e teste realizado com sucesso! ✅' },

  cardapio: { category: 'CARDÁPIO', text: 'Vou iniciar a configuração do seu cardápio. Durante o processo, vou conferir categorias, produtos, preços e adicionais para deixar tudo organizado corretamente.' },
  revisao: { category: 'CARDÁPIO', text: 'Finalizei a configuração inicial do cardápio. Peço que confira os produtos, preços, descrições e adicionais para verificarmos se está tudo correto.' },
  alteracao: { category: 'CARDÁPIO', text: 'Claro! Pode me informar quais alterações precisam ser realizadas no cardápio? Se possível, envie o nome do produto/categoria e o que precisa ser modificado.' },

  teste: { category: 'PEDIDO TESTE', text: 'Agora precisamos realizar um pedido teste para validar se o fluxo está funcionando corretamente do início ao fim.' },
  testesite: { category: 'PEDIDO TESTE', text: 'Vou realizar um pedido pelo cardápio digital para verificarmos recebimento, impressão e informações do pedido.' },
  testeok: { category: 'PEDIDO TESTE', text: 'Pedido teste realizado e recebido corretamente! ✅ A configuração dessa etapa está funcionando normalmente.' },

  pagamento: { category: 'PAGAMENTO', text: 'Agora vamos configurar as formas de pagamento disponíveis para os seus clientes. Pode me informar quais formas vocês aceitam atualmente?' },
  pix: { category: 'PAGAMENTO', text: 'Para configurar o pagamento via PIX, poderia me informar a chave PIX que será utilizada?' },
  troco: { category: 'PAGAMENTO', text: 'Vocês trabalham com pagamento em dinheiro? Caso sim, podemos deixar habilitada a opção para o cliente informar se precisa de troco.' },

  entrega: { category: 'ENTREGA / RETIRADA', text: 'Agora precisamos configurar as informações de entrega. Pode me informar quais regiões/bairros vocês atendem e as respectivas taxas?' },
  retirada: { category: 'ENTREGA / RETIRADA', text: 'Vocês trabalham com retirada no estabelecimento? Se sim, podemos deixar essa modalidade disponível no cardápio.' },
  taxa: { category: 'ENTREGA / RETIRADA', text: 'Pode me informar os bairros/regiões atendidos e o valor da taxa de entrega de cada um? Assim consigo realizar a configuração corretamente.' },

  horario: { category: 'HORÁRIOS', text: 'Pode me informar os dias e horários de funcionamento do estabelecimento para configurarmos o recebimento dos pedidos?' },
  intervalo: { category: 'HORÁRIOS', text: 'Existe algum intervalo durante o funcionamento em que vocês não recebem pedidos? Por exemplo, funcionamento no almoço e depois novamente à noite.' },
  horariook: { category: 'HORÁRIOS', text: 'Horários de funcionamento configurados! ✅ Recomendo apenas conferir no cardápio se a abertura e o fechamento estão ocorrendo conforme esperado.' },

  whatsapp: { category: 'WHATSAPP / CONTATO', text: 'Qual número de WhatsApp deve ficar vinculado ao estabelecimento? Pode me enviar com DDD, por favor?' },
  numero: { category: 'WHATSAPP / CONTATO', text: 'Pode confirmar para mim se este é o número correto para contato e recebimento das informações?' },
  wppok: { category: 'WHATSAPP / CONTATO', text: 'WhatsApp configurado! ✅ Vamos realizar um teste para confirmar se o direcionamento está ocorrendo corretamente.' },

  config: { category: 'CONFIGURAÇÃO', text: 'Vou realizar algumas configurações técnicas agora. Pode levar alguns minutos; assim que finalizar, aviso você por aqui.' },
  aguarde: { category: 'CONFIGURAÇÃO', text: 'Estou realizando as configurações neste momento. Só um instante, por favor. Assim que concluir essa etapa, retorno por aqui.' },
  validar: { category: 'CONFIGURAÇÃO', text: 'A configuração foi realizada. Agora vou fazer algumas validações para confirmar se está tudo funcionando corretamente.' },

  integracao: { category: 'INTEGRAÇÃO', text: 'Agora vamos realizar a configuração da integração. Primeiro vou verificar os dados necessários e depois faremos um teste para validar o funcionamento.' },
  integteste: { category: 'INTEGRAÇÃO', text: 'Integração configurada. Vou realizar um pedido teste para verificar se as informações estão chegando corretamente.' },
  integok: { category: 'INTEGRAÇÃO', text: 'Integração validada com sucesso! ✅ O teste foi realizado e a comunicação está funcionando corretamente.' },

  ola: { category: 'SAUDAÇÃO / ATENDIMENTO', text: 'Olá! Tudo bem? 😊 Meu nome é Micael e vou te auxiliar durante o processo de implementação e configuração.' },
  inicio: { category: 'SAUDAÇÃO / ATENDIMENTO', text: 'Olá! Tudo bem? Vamos dar continuidade à sua implementação. Vou te orientar durante as próximas configurações.' },
  retorno: { category: 'SAUDAÇÃO / ATENDIMENTO', text: 'Olá! Estou retornando para darmos continuidade à configuração. Podemos prosseguir?' },

  finalizar: { category: 'FINALIZAÇÃO', text: 'Finalizamos as principais configurações! ✅ Realizamos os testes necessários e está tudo funcionando corretamente.' },
  concluido: { category: 'FINALIZAÇÃO', text: 'Configuração concluída com sucesso! Qualquer dúvida durante a utilização, nossa equipe estará à disposição para auxiliar.' },
  despedida: { category: 'FINALIZAÇÃO', text: 'Por aqui finalizamos nossa configuração. Agradeço pela atenção durante o processo e desejo ótimas vendas! 🚀' }
};

function rwolfCloneDefaults() {
  return JSON.parse(JSON.stringify(RWOLF_DEFAULT_MACROS));
}



export { rwolfCloneDefaults };
