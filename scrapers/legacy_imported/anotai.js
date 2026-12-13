class ScrapyAnotai {
  constructor() {
    this.scrapedData = [];
    this.titleRestaurant = ""
    this.avisos = [];
  }

  sleep(ms) {     return new Promise(resolve => setTimeout(resolve, ms)); }

  // Captura preços sem transformar ausência de valor em zero.
  parseMoney(text) {
    const match = String(text || '').replace(/\u00a0/g, ' ').match(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{1,2}|\d+\.\d{2}|\d+,\d{1,2}|\d+)(?!\d)/);
    if (!match) return '';
    let value = match[1];
    if (value.includes(',')) value = value.replace(/\./g, '').replace(',', '.');
    const n = Number(value);
    return Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '';
  }

  readPrice(root, selectors) {
    if (!root) return '';
    for (const selector of selectors) {
      for (const el of root.querySelectorAll(selector)) {
        const text = (el.textContent || '').trim();
        if (!/R\$|\d+[,.]\d{2}/.test(text)) continue;
        const value = this.parseMoney(text);
        if (value !== '') return value;
      }
    }
    return '';
  }

  productPriceFromCard(card) {
    return this.readPrice(card, [
      '.price__now', '.price-value', '.item-card__price',
      '[class*="price"]', '[class*="Price"]', '[data-testid*="price"]'
    ]);
  }


  // Catalogo estruturado Anota AI: os grupos estao em menu_aux, ligados por next_steps.category.
  async scrapeStructuredMenu() {
    let catalog = window.__HERMES_ANOTAI_CATALOG_177__ || null;
    let failure = window.__HERMES_ANOTAI_DIAGNOSTIC_177__ || '';
    if (!catalog) {
      try {
        const response = await fetch('https://api.anota.ai/clientauth/nm-category/menu-merchant?displaySources=DIGITAL_MENU', {
          credentials: 'include', cache: 'reload', headers: { Accept: 'application/json' }
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const payload = await response.json();
        catalog = payload?.data?.menu || payload?.menu;
      } catch (err) { failure = [failure, String(err?.message || err)].filter(Boolean).join('; '); }
    }
    if (!catalog || !Array.isArray(catalog.menu) || !Array.isArray(catalog.menu_aux)) {
      this.avisos = ['Anota AI: API estruturada nao acessivel (' + (failure || 'formato inesperado') + '). Usando leitura visual; complementos podem faltar.'];
      console.warn(this.avisos[0]);
      return false;
    }
    const auxiliary = new Map(catalog.menu_aux.map(g => [String(g.category_id), g]));
    const money = n => Number(n).toFixed(2).replace('.', ',');
    const validMoney = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
    const warnings = Array.isArray(this.avisos) ? [...this.avisos] : [];
    this.scrapedData = catalog.menu.map(category => ({
      categoryName: String(category.title || '').trim(),
      productsCategory: (category.itens || []).filter(p => p && !p.only_pdv).map(product => {
        const steps = Array.isArray(product.next_steps) ? product.next_steps : [];
        const complementsDict = steps.map(step => {
          const group = auxiliary.get(String(step.category));
          if (!group) {
            warnings.push('Anota AI: grupo auxiliar nao localizado para ' + product.title + ' (' + step.category + ')');
            return null;
          }
          const options = (group.itens || []).filter(o => o && o.title && !o.only_pdv).map(o => ({
            optionTitle: String(o.title).trim(),
            optionPrice: validMoney(o.price) ? money(o.price) : '',
            optionDescription: String(o.description || '').trim(),
            optionImg: /^https?:\/\//.test(o.image || '') ? o.image : ''
          }));
          if (!options.length) return null;
          const minQtd = Math.max(0, Number(step.min) || 0);
          const maxQtd = Math.max(1, Number(step.max) || 1);
          // price_model=1 no cardapio de pizzas corresponde a escolha por valor mais alto.
          // Nunca somar os precos integrais dos sabores ao valor base.
          const calculoComplementos = Number(step.price_model) === 1 ? 'Mais cara' : 'Soma';
          return {
            nameComplement: String(group.title || '').trim(),
            typeComplement: maxQtd === 1 ? 'Apenas uma opcao' : 'Mais de uma opcao com repeticao',
            minQtd, maxQtd, calculoComplementos,
            options
          };
        }).filter(Boolean);
        const base = validMoney(product.price) ? product.price : null;
        const flavor = complementsDict.find(g => g.calculoComplementos === 'Mais cara');
        const flavorPrices = flavor ? flavor.options.map(o => Number(o.optionPrice.replace(',', '.'))).filter(Number.isFinite) : [];
        // O preco base da pizza na API e zero; o menor sabor e o preco inicial exibido.
        // Para evitar dupla cobranca, mantemos zero quando o grupo calcula 'Mais cara'.
        const price = base === null ? '' : money(base);
        if (flavor && base === 0 && flavorPrices.length) {
          warnings.push('Anota AI: ' + product.title + ' usa preco definido pelos sabores (a partir de R$ ' + money(Math.min(...flavorPrices)) + '); base 0,00 mantida para evitar cobranca duplicada.');
        }
        return {
          title: String(product.title || '').trim(), price,
          imgSrc: /^https?:\/\//.test(product.image || '') ? product.image : '',
          descricao: String(product.description || '').trim(), complementsDict
        };
      })
    })).filter(c => c.categoryName && c.productsCategory.length);
    for (const category of this.scrapedData) {
      category.productsCategory = category.productsCategory.filter(product => {
        if (product.price !== '') return true;
        warnings.push('Anota AI: produto "' + product.title + '" ignorado na exportacao porque a API nao informou preco.');
        return false;
      });
    }
    this.scrapedData = this.scrapedData.filter(category => category.productsCategory.length);
    const groupCount = this.scrapedData.reduce((sum, c) => sum + c.productsCategory.reduce((n, p) => n + p.complementsDict.length, 0), 0);
    if (catalog.menu_aux.length && !groupCount) {
      warnings.push('Anota AI: API retornou ' + catalog.menu_aux.length + ' grupos auxiliares, mas nenhum foi associado aos produtos. Verificar next_steps.');
    }
    this.avisos = warnings;
    this.titleRestaurant = document.title || 'Anota AI';
    console.info('Anota AI: catalogo estruturado carregado', this.scrapedData.length, 'categorias',
      this.scrapedData.reduce((n,c) => n+c.productsCategory.reduce((v,p) => v+p.complementsDict.length,0),0), 'grupos');
    return this.scrapedData.length > 0;
  }

  async checkAndScrape() {
    if (await this.scrapeStructuredMenu()) return;
    const apiWarnings = Array.isArray(this.avisos) ? [...this.avisos] : [];
    await this.sleep(500);
    const categoryCards = document.querySelectorAll('.category-card__container, .box.-img');
    if (categoryCards.length > 0) {
      await this.clickCategoryCards();
    } else {
      await this.clickProductCards();
    }
    this.avisos = [...apiWarnings, ...(this.avisos || []).filter(w => !apiWarnings.includes(w))];
    // Nunca exportar produtos sem preco comprovado: importacao pode falhar ou criar preco incorreto.
    // Preservar as categorias e os demais produtos/complementos intactos.
    for (const category of this.scrapedData) {
      category.productsCategory = (category.productsCategory || []).filter(product => {
        if (product.price !== '' && product.price !== null && product.price !== undefined) return true;
        this.avisos.push('Anota AI: produto "' + product.title + '" ignorado na exportacao porque o site nao informou preco; cadastre-o manualmente apos conferir o valor.');
        return false;
      });
    }
    this.scrapedData = this.scrapedData.filter(category => category.productsCategory.length);
    if (this.scrapedData.some(c => (c.productsCategory || []).some(p => (p.complementsDict || []).length))) {
      this.avisos = this.avisos.map(w => w.includes('complementos podem faltar') ? w.replace('complementos podem faltar', 'complementos recuperados visualmente; confira grupos obrigatorios') : w);
    }
  }

  async clickCategoryCards() {
      let categoryGrid = document.querySelector('.category-grid, .categories-grid');
      if (!categoryGrid) return this.clickProductCards();
      let categoryCards = categoryGrid.querySelectorAll('.category-card__container, .box.-img');

  
      for await (const categoryCardIndex of [...Array(categoryCards.length).keys()]) {
          await this.sleep(500);

          let categoryGrid = document.querySelector('.category-grid, .categories-grid');
          let categoryCards = categoryGrid.querySelectorAll('.category-card__container, .box.-img');
          let categoryCard = categoryCards[categoryCardIndex];
  
          console.log({ categoryCards, categoryCard });
          // Adicione um tempo de espera antes do clique para garantir que a página esteja pronta
          await this.sleep(1000);
          // Use o método scrollIntoView para garantir que o elemento esteja visível
          categoryCard.scrollIntoView();
          // Clique no elemento
          categoryCard.click();
          console.log("clicou")
          // Aguarde um tempo suficiente após o clique antes de chamar clickProductCards
          await this.sleep(1000);
          // Chame clickProductCards
          await this.clickProductCards();
          console.log("executou!")
          // Aguarde antes de voltar à página anterior
          await this.sleep(1000);
          // Volte à página anterior
          await this.backPage();
      }
  }

  async checkRepetition(complementExpandable) { 
    let button = complementExpandable.querySelector(".icon-container.-align");
    if (button) {
      return "com repeticao";
    } else {
      return "sem repeticao";
    }
}


  async processTypeComplement(text, root) {
    const t = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const numbers = [...t.matchAll(/\d+/g)].map(x => Number(x[0]));
    let min = 0, max = 0;
    if (/\b(?:escolha|selecione)\s+de\s+\d+\s+(?:ate|a)\s+\d+/.test(t) || /entre\s+\d+\s+(?:a|e|ate)\s+\d+/.test(t)) {
      min = numbers[0] || 0; max = numbers[1] || 0;
    } else if (/\b(?:ate|no maximo)\s+\d+/.test(t)) {
      max = numbers[0] || 0;
    } else if (/\b(?:escolha|selecione)\s+\d+/.test(t)) {
      min = numbers[0] || 0; max = min;
    }
    if (!max) max = 1;
    const repetition = root && root.querySelector('.item-chooser:not(.is-variant)') ? 'com repeticao' : 'sem repeticao';
    return [max === 1 ? 'Apenas uma opcao' : 'Mais de uma opcao ' + repetition, min, max];
  }

  getDetailRoot() {
    // A tela de carrinho contem .addons com escolhas ja feitas, NAO o catalogo.
    // A coleta deve ocorrer exclusivamente na pagina de configuracao do produto.
    if (document.querySelector('.cart.router-view') && !document.querySelector('.item-header-container, .profile')) return null;
    const header = document.querySelector('.item-header-container, .profile');
    if (!header) return document.querySelector('.product-page, .product-detail, .product-details, [class*="product-page"], [class*="productPage"], [role="dialog"]');
    return header.closest('.product-page, .product-detail, .product-details, [class*="product-page"], [class*="productPage"], [role="dialog"], main') || header.parentElement?.parentElement || header;
  }

  normalizedText(node) { return (node?.textContent || '').replace(/\s+/g, ' ').trim(); }

  // Identifica secoes por seus CONTROLES, evitando usar o texto da descricao
  // ou escolhas historicas do carrinho como opcoes comercializaveis.
  async collectComplements() {
    const detail = this.getDetailRoot();
    if (!detail) return [];
    // Anota AI 2026: grupos .additional-category, itens .category-chooser > .item.
    // Mesmo recolhidos visualmente, seus nos permanecem no DOM.
    const groupSelector = [
      '.additional-category .collapse', '.expandable', '.collapse', '.complement-group', '.option-group',
      '.additional-group', '.additionals-group',
      '[class*="complement-group"]', '[class*="option-group"]',
      '[class*="additional-group"]', '[class*="additionals-group"]',
      '[class*="modifier-group"]', '[class*="modifierGroup"]',
      '[class*="addon-group"]', '[class*="addonGroup"]',
      '[class*="choice-group"]', '[class*="choiceGroup"]',
      '[class*="product-option"]', '[class*="ProductOption"]'
    ].join(', ');
    const optionSelector = [
      '.category-chooser > .item', '.chooser.column', '.additional-item', '[class*="option-item"]',
      '[class*="optionItem"]', '[class*="additional-item"]',
      '[class*="additionalItem"]', '[class*="modifier-item"]',
      '[class*="modifierItem"]', '[class*="addon-item"]',
      '[class*="addonItem"]', '[class*="choice-item"]',
      '[class*="choiceItem"]'
    ].join(', ');
    let sections = [...detail.querySelectorAll('.additional-category > .collapse')];
    if (!sections.length) sections = [...detail.querySelectorAll(groupSelector)].filter(el => !el.closest('.cart.router-view, .upsell-carousel'));
    if (!sections.length) sections = [...detail.querySelectorAll('.expandable__fixed.pointer.bg-grey-12, .header.-expandable')].map(el => el.parentElement).filter(Boolean);
    // Usar secoes mais internas quando containers genericos incluem varios grupos.
    sections = sections.filter(el => !sections.some(child => child !== el && el.contains(child) && child.querySelector(optionSelector)));
    const result = [], used = new Set();
    for (const section of sections) {
      if (!section.isConnected) continue;
      const header = section.querySelector('.expandable__fixed.pointer.bg-grey-12, .header.-expandable, [class*="group-header"], [class*="groupHeader"], [class*="addon-header"]') || section.firstElementChild || section;
      const titleEl = header.querySelector('.breadcrumb-title, .expandable__fixed__header__text__title, .header .title, [class*="group-title"], [class*="groupTitle"], h2, h3, h4');
      let name = this.normalizedText(titleEl);
      if (!name) name = this.normalizedText(header).split(/(?:Escolha|Selecione|Obrigat[oó]rio|Opcional|M[ií]nimo|M[aá]ximo)/i)[0].trim();
      if (!name || name.length > 110 || used.has(name)) continue;
      const subtitle = this.normalizedText(header.querySelector('.expandable__fixed__header__text__subtitle, .header .description, [class*="subtitle"], [class*="rule"]')) || this.normalizedText(header);
      if (!section.querySelector(optionSelector)) {
        const toggle = header.matches('button, [role="button"]') ? header : header.querySelector('button, [role="button"], [aria-expanded="false"]') || (header.classList.contains('pointer') ? header : null);
        if (toggle && toggle.getAttribute('aria-expanded') !== 'true') {
          toggle.click();
          await this.sleep(450);
        }
      }
      let nodes = [...section.querySelectorAll('.category-chooser > .item')];
      if (!nodes.length) nodes = [...section.querySelectorAll(optionSelector)];
      // Em layouts com input + label, o controle define a opcao.
      if (!nodes.length) nodes = [...section.querySelectorAll('label:has(input[type="checkbox"]), label:has(input[type="radio"]), [role="checkbox"], [role="radio"]')];
      nodes = nodes.filter(el => !nodes.some(parent => parent !== el && parent.contains(el)));
      const options = [], seen = new Set();
      for (const option of nodes) {
        const titleEl = option.querySelector('.item-chooser .name, .chooser-info .weight-700, .weight-700.text-black, .name, [class*="option-name"], [class*="optionName"], [class*="item-name"], [class*="itemName"], label, .title');
        let title = this.normalizedText(titleEl);
        if (!title) title = this.normalizedText(option).replace(/R\$\s*[\d.,]+/g, '').trim();
        if (!title || title.length > 140 || seen.has(title)) continue;
        seen.add(title);
        const priceEl = option.querySelector('.price__now, .price, [class*="option-price"], [class*="optionPrice"], [class*="price"]');
        const value = priceEl ? this.parseMoney(priceEl.textContent) : '';
        options.push({optionTitle: title, optionPrice: value || '0,00', optionDescription: this.normalizedText(option.querySelector('.item-chooser .description, .chooser-info__description, .description')), optionImg: (/item_no_image/.test(option.querySelector('img')?.src || '') ? '' : (option.querySelector('img')?.src || ''))});
      }
      if (!options.length) continue;
      used.add(name);
      const [typeComplement, minQtd, maxQtd] = await this.processTypeComplement(subtitle, section);
      if (minQtd > maxQtd || minQtd > options.length) {
        this.avisos.push('Anota AI: limite de selecao inconsistente no grupo "' + name + '"; confira no site.');
        continue;
      }
      result.push({nameComplement: name, typeComplement, minQtd, maxQtd, required: /obrigat/i.test(subtitle) ? 'Obrigatório' : '', options});
    }
    return result;
  }

  async clickProductCards() {
    console.log("executando..");
    await this.sleep(1000);
    let categoryDivs = document.querySelectorAll('.category-container, .category-details');

    for await (const categoryIndex of [...Array(categoryDivs.length).keys()]) {
        let categoryDivs = document.querySelectorAll('.category-container, .category-details');
        let categoryDiv = categoryDivs[categoryIndex];
        let categoryNameElement = categoryDiv.querySelector('h2.title, .navigation-header__title');
        let categoryName = categoryNameElement ? categoryNameElement.textContent : "";
        console.log(categoryName);
        let productCards = categoryDiv.querySelectorAll(".item-card.item");

        let productData = [];
        let complementsDict;
        for await (const productIndex of [...Array(productCards.length).keys()]) {
            let categoryDivs = document.querySelectorAll('.category-container, .category-details');
            let categoryDiv = categoryDivs[categoryIndex];
            let productCards = categoryDiv.querySelectorAll(".item-card.item");
            let productCard = productCards[productIndex];

            await this.sleep(500);
            if (productCard.querySelector('.badge') && productCard.querySelector('.badge').textContent === 'Esgotado') {
                console.log("Produto esgotado, pulando...");
                continue; // Pular para o próximo produto se estiver esgotado
            }
            const cardPrice = this.productPriceFromCard(productCard);
            productCard.click();
            await this.sleep(500);

            let productContainer = document.querySelector('.item-header-container, .profile');
            if (!productContainer) { console.warn('Anota AI: detalhe indisponível; pulando card.'); window.history.back(); await this.sleep(700); continue; }
            let titleElement = productContainer.querySelector('span.font-5, .name');
            let priceElement = productContainer.querySelector('span.price__now.font-3, .price-value');
            let imgElement = productContainer.querySelector('img');
            let descricaoElement = productContainer.querySelector('span.weight-400, .description');
            let productTitle = titleElement ? titleElement.textContent : "";
            let priceText = priceElement ? priceElement.textContent : "";
            let productPrice = this.readPrice(productContainer, [
              'span.price__now.font-3', '.price-value', '.price__now',
              '[data-testid*="price"]', '[class*="product-price"]',
              '[class*="productPrice"]', '[class*="price"]'
            ]) || cardPrice;
            if (!productPrice) console.warn('Anota AI: preço não encontrado para', productTitle);
            let imgSrc = imgElement ? imgElement.src : "";
            let productDescricao = descricaoElement ? descricaoElement.textContent : "";

            // Read groups only inside the current product detail, never from background cards.
            await this.sleep(350);
            complementsDict = await this.collectComplements();
            if (!complementsDict.length && /pizza|sabor|borda/i.test(productTitle + ' ' + productDescricao)) {
              console.warn('Anota AI: personalizacoes possiveis nao recuperadas para', productTitle, '- verificar dados da pagina de configuracao; carrinho nao e fonte de catalogo.');
            }

          productData.push({
            title: productTitle,
            price: productPrice,
            imgSrc: imgSrc,
            descricao: productDescricao,
            complementsDict: complementsDict
          });
          console.log("- - - - - - - - - - - - - - - - - ")
          console.log("NOME PRODUTO: ", productTitle)
          console.log("PREÇO PRODUTO: ", productPrice)
          console.log("IMAGEM: ", imgSrc)
          console.log("DESCRIÇAO: ", productDescricao)
          console.log("- - - - - - - - - - - - - - - - - ")
          console.log("                                  ")
          await this.sleep(1000)
          window.history.back();
          await this.sleep(1000)
          
      }
      this.scrapedData.push({
        categoryName: categoryName,
        productsCategory: productData
      });
      //await this.backPage(); 
    }
    //alert("Finalizado!")
}


async backPage() {

  await this.sleep(1000);

  window.history.back()
//   let back = document.querySelector('.icon-container.navigation-header__back__icon, .icon, .floating-btn.-back')
//   if (back) {
//     console.log("Voltou")
//     back.click()
// }
}
}

function desativarAlerta() {
  const alertContainer = document.querySelector('[data-testid="alert-container"]');
  if (alertContainer) {
    alertContainer.remove();
  }
}
// Chame a função desativarAlerta antes de executar outras ações
desativarAlerta();

;window.ScrapyAnotai = typeof ScrapyAnotai !== "undefined" ? ScrapyAnotai : window.ScrapyAnotai;
