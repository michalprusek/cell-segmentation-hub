export default {
  common: {
    appName: 'SpheroSeg',
    loading: 'Načítání...',
    save: 'Uložit',
    cancel: 'Zrušit',
    apply: 'Použít',
    dismiss: 'Zavřít',
    delete: 'Smazat',
    edit: 'Upravit',
    actions: 'Akce',
    show: 'Zobrazit',
    hide: 'Skrýt',
    create: 'Vytvořit',
    search: 'Hledat',
    error: 'Chyba',
    success: 'Úspěch',
    back: 'Zpět',
    signIn: 'Přihlásit se',
    signUp: 'Registrovat se',
    signOut: 'Odhlásit se',
    settings: 'Nastavení',
    profile: 'Profil',
    dashboard: 'Přehled',
    project: 'Projekt',
    projects: 'Projekty',
    polygon: 'Polygon',
    newProject: 'Nový projekt',
    upload: 'Nahrát',
    uploadImages: 'Nahrát obrázky',
    recentAnalyses: 'Nedávné analýzy',
    noProjects: 'Nebyly nalezeny žádné projekty',
    noImages: 'Nebyly nalezeny žádné obrázky',
    createYourFirst: 'Vytvořte svůj první projekt pro začátek',
    tryAgain: 'Zkusit znovu',
    cancelling: 'Rušení...',
    deleting: 'Mazání...',
    retry: 'Zkusit znovu',
    retrying: 'Opakuji pokus...',
    retryAttempt: 'Pokus {{attempt}} z {{max}}',
    retryingIn: 'Zkouším znovu za {{seconds}} sekund...',
    nextRetryIn: 'Další pokus za {{seconds}}s',
    operationFailed: 'Operace selhala',
    unexpectedError: 'Nastala neočekávaná chyba',
    failedToLoad: 'Načtení selhalo',
    loadingFailed: 'Načtení selhalo. Zkuste to prosím znovu.',
    networkError: 'Chyba sítě. Zkontrolujte prosím připojení.',
    refreshPage: 'Obnovit stránku',
    tryAgainLater: 'Zkuste to prosím později',
    email: 'Email',
    password: 'Heslo',
    name: 'Jméno',
    description: 'Popis',
    date: 'Datum',
    status: 'Stav',
    images: 'Obrázky',
    image: 'Obrázek',
    projectName: 'Název projektu',
    projectDescription: 'Popis projektu',
    theme: 'Motiv',
    language: 'Jazyk',
    light: 'Světlý',
    dark: 'Tmavý',
    system: 'Systémový',
    account: 'Účet',
    notifications: 'Oznámení',
    passwordConfirm: 'Potvrdit heslo',
    manageAccount: 'Spravovat účet',
    getStarted: 'Začít',
    learnMore: 'Zjistit více',
    documentation: 'Dokumentace',
    changePassword: 'Změnit heslo',
    deleteAccount: 'Smazat účet',
    termsOfService: 'Podmínky služby',
    privacyPolicy: 'Zásady ochrany osobních údajů',
    createAccount: 'Vytvořit účet',
    signInToAccount: 'Přihlásit se k účtu',
    sort: 'Řadit',
    no_preview: 'Žádný náhled',
    openMenu: 'Otevřít menu',
    logOut: 'Odhlásit se',
    pageNotFound: 'Ojoj! Stránka nebyla nalezena',
    returnToHome: 'Návrat domů',
    next: 'Další',
    copy: 'Kopírovat',
    close: 'Zavřít',
    noImage: 'Žádný obrázek',
    untitledImage: 'Nepojmenovaný obrázek',
    rename: 'Přejmenovat',
    redirectingToDashboard: 'Přesměrování na přehled...',
  },
  landing: {
    hero: {
      eyebrow: 'Segmentace biomedicínských obrazů · ÚTIA AV ČR',
      title: 'Segmentace pro každý vzorek, který nasnímáte.',
      subtitle:
        'Sféroidy a jejich rozpad, rány ze scratch assay, morfologie spermií, vlákna mikrotubulů, mikrokapsle, neurony a jejich výběžky — pro každý typ natrénovaný model, pro všechny jeden editor a export, kterému ImageJ, COCO i YOLO rozumí.',
      getStarted: 'Začít',
      learnMore: 'Co všechno zvládne',
      backupNoticeTitle: 'Nechte si vlastní kopii svých snímků.',
      backupNotice:
        'Nahrané obrazové soubory zálohované nejsou. Váš účet, projekty a výsledky segmentace se zálohují denně.',
    },
    specimens: {
      trayLabel: 'Vyberte vzorek',
      spheroid: {
        label: 'Sféroid',
        detail:
          'Světlé pole, 2048 × 2048. Jeden nádorový sféroid, obrys červeně od modelu HRNet — přesně ten obrys, který vám editor nabídne k úpravě.',
        alt: 'Snímek jednoho nádorového sféroidu ve světlém poli s červeně vykresleným segmentačním obrysem.',
      },
      disintegration: {
        label: 'Rozpadající se sféroid',
        detail:
          'Světlé pole, 2048 × 2048, 48 hodin od začátku rozpadového testu. Husté jádro je zeleně, každá buňka, která se od něj oddělila, červeně. Přesně z tohoto rozdělení se počítá podíl mimo jádro i index rozpadu.',
        alt: 'Snímek rozpadajícího se sféroidu ve světlém poli: husté jádro obtažené zeleně, každá oddělená buňka červeně.',
      },
      wound: {
        label: 'Rána ze scratch assay',
        detail:
          'Scratch assay, 2048 × 2048. Otevřená rána je červená hranice; ostrůvky buněk uvnitř jsou modré a od plochy rány se odečítají.',
        alt: 'Snímek ze scratch assay s otevřenou ranou obtaženou červeně a čtyřmi ostrůvky buněk uvnitř obtaženými modře.',
      },
      sperm: {
        label: 'Morfologie spermií',
        detail:
          'Světlé pole, 1360 × 1024. Každá buňka je vedena jako tři lomené čáry místo jedné plochy — hlavička zeleně, krček oranžově, bičík azurově — takže každý úsek lze změřit zvlášť.',
        alt: 'Snímek dvou spermií ve světlém poli, každá vedená třemi barevnými lomenými čarami: zelená hlavička, oranžový krček, azurový bičík.',
      },
      microtubule: {
        label: 'Vlákna mikrotubulů',
        detail:
          'Časosběr v IRM, snímek 30. Každé vlákno má vlastní osu a barvu podle identifikátoru dráhy — tu si drží po celém časosběru, takže kymograf sleduje jedno konkrétní vlákno, ne to zrovna nejbližší.',
        alt: 'Snímek mikrotubulů v interferenčním reflexním kontrastu, každé vlákno vedené osou ve vlastní barvě.',
      },
      microcapsule: {
        label: 'Mikrokapsle',
        detail:
          'Světlé pole, 1280 × 1024. Dvě celé kapsle jsou obtaženy červeně — právě u nich se počítá plocha, obvod a kompaktnost. Kapsle uříznuté okrajem snímku červený obrys nemají: model je označí a do statistik nevstupují.',
        alt: 'Snímek mikrokapslí ve světlém poli, dvě celé kapsle obtažené červeně, kapsle uříznuté okrajem snímku bez obrysu.',
      },
      neurite: {
        label: 'Neurity a somata',
        detail:
          'Konfokální fluorescence, tubulinový kanál — výřez 1400 × 1400 ze snímku 6657 × 6664. Každý neuron se dělí na dvě třídy: tělo buňky purpurově, každý jeho výběžek azurově, takže počet somat i délka výběžků se měří odděleně, ne jako jedna skvrna.',
        alt: 'Konfokální fluorescenční snímek kultivovaných neuronů, tělo každé buňky obtažené purpurově a výběžky z něj vycházející azurově.',
      },
    },
    about: {
      badge: 'Kdo za tím stojí',
      title: 'Odkud platforma pochází',
      developedByIntro: 'Naše platforma byla vyvinuta Ing.',
      developerName: 'Michalem Průškem',
      developedByRest:
        ', doktorandem Fakulty jaderné a fyzikálně inženýrské ČVUT v Praze a výzkumným pracovníkem Ústavu teorie informace a automatizace AV ČR (ÚTIA), pod vedením Ing. Adama Novozámského, Ph.D., a prof. Ing. Filipa Šroubka, Ph.D., DSc.',
      description2:
        'Tento projekt je ve spolupráci se skupinou Ing. Silvie Rimpelové, Ph.D. z Ústavu biochemie a mikrobiologie VŠCHT Praha.',
      description3:
        'Začalo to u nádorových sféroidů a rostlo to s experimenty, které nám naši spolupracovníci nosili: rozpadové testy, rány ze scratch assay, morfologie spermií, časosběry mikrotubulů, mikrokapsle a kultivované neurony. Každý typ vzorku má vlastní natrénovaný model, vlastní metriky a vlastní export — a za nimi jeden editor.',
      contactText: 'Pro dotazy nás prosím kontaktujte na',
      supportText:
        'Pokud byste chtěli projekt podpořit finančně, ozvěte se mi prosím na',
    },
    citation: {
      badge: 'Citace',
      title: 'Jak citovat SpheroSeg',
      intro:
        'Pokud vám SpheroSeg pomohl ve výzkumu, citujte ho prosím. Citace závisí na modulu, který jste použili, proto ho vyberte níže:',
      copyBibtex: 'Kopírovat BibTeX',
      copied: 'BibTeX zkopírován do schránky',
      copyFailed:
        'Kopírování se nezdařilo. Označte text a zkopírujte ho ručně.',
      modulesLabel: 'Modul',
      otherModule: 'Jiný modul / SpheroSeg jako celek',
      notes: {
        dinov3:
          'Tyto váhy jsou odvozeným dílem DINOv3 a šíří se pod licencí DINOv3: pokud publikujete výsledky získané s jejich pomocí, uveďte, že jste použili DINOv3.',
      },
    },
    acknowledgments: {
      badge: 'Poděkování',
      title: 'Zvláštní poděkování',
      lukasIntro: 'Děkujeme',
      lukasName: 'Lukáši Veškrnovi',
      lukasContribution:
        'za poskytnutí celého modulu pro segmentaci hojení ran (wound healing) této platformě.',
      visitPage: 'Navštívit stránku',
      // Heading only: the e-INFRA CZ formula itself is shown in English
      // in every locale (src/lib/einfraAcknowledgement.ts).
      computeLabel: 'Výpočetní prostředky',
    },
    cta: {
      title: 'Přineste vlastní snímky.',
      subtitle:
        'Založte projekt, vyberte typ vzorku a nahrajte sérii snímků. Model běží na GPU a výsledek se rovnou otevře v editoru, připravený k úpravám.',
      cardDescription: 'Registrace je otevřená — pozvánku nepotřebujete',
      createAccount: 'Vytvořit účet',
    },
    features: {
      badge: 'Co umí',
      title: 'Jeden editor, ať máte na sklíčku cokoli',
      subtitle:
        'Každý typ vzorku má vlastní model a vlastní metriky. Všechno další — úpravy, sledování v čase, export — je už stejné.',
      cards: {
        models: {
          title: 'Model pro každý typ vzorku',
          description:
            'Typ vzorku zvolíte při zakládání projektu a nabídnou se jen modely, které k němu sedí. Samotné sféroidy jich mají pět, od U-Netu za 200 ms po Mamba bottleneck pro snímky z neznámého mikroskopu.',
        },
        stacks: {
          title: 'Časosběry a série, nejen jednotlivé snímky',
          description:
            'MP4, AVI, MOV, MKV i WebM, vícestránkový TIFF a Nikon ND2 se nahrají jako jedna položka a rozbalí se na snímky. Vícekanálové akvizice si kanály ponechají a vy vyberete, ze kterého model čte.',
        },
        tracking: {
          title: 'Identita, která přežije posun v čase',
          description:
            'Mikrotubuly se mezi snímky páruje geometrie křivek, takže si vlákno drží své id i barvu po celé akvizici — a kymograf měří právě to vlákno, ne to zrovna nejbližší.',
        },
        corrections: {
          title: 'Cokoli opravíte ručně',
          description:
            'Táhněte vrcholy, rozdělte slitý objekt na dva, přidejte body na obrysu, spojte dvě lomené čáry, přeznačte třídu. Úpravy se ukládají k obrázku, nedrží se jen v prohlížeči.',
        },
        measurements: {
          title: 'Čísla, v souborech, které otevřou i jiné nástroje',
          description:
            'Plocha, obvod, Feretův průměr, délka lomené čáry a intenzita po kanálech — export do XLSX i do COCO, YOLO, ROI sad pro ImageJ a anotací pro CVAT.',
        },
        batch: {
          title: 'Dimenzováno na celý experiment',
          description:
            'Dávky až 10 000 snímků běží na GPU a fronta odsouvá toho, koho právě obsloužila, takže jeden 600snímkový časosběr nezablokuje ostatní.',
        },
      },
    },
  },
  dashboard: {
    manageProjects: 'Spravujte své výzkumné projekty a analýzy',
    projectGallery: 'Galerie Projektů',
    projectGalleryDescription:
      'Procházejte a spravujte všechny své segmentační projekty',
    statsOverview: 'Přehled statistik',
    totalProjects: 'Celkem projektů',
    activeProjects: 'Aktivní projekty',
    totalImages: 'Celkem obrázků',
    totalAnalyses: 'Celkem analýz',
    lastUpdated: 'Naposledy aktualizováno',
    noProjectsDescription:
      'Zatím jste nevytvořili žádný projekt. Vytvořte svůj první projekt pro začátek.',
    noImagesDescription: 'Nahrajte několik obrázků pro začátek',
    searchProjectsPlaceholder: 'Hledat projekty a složky…',
    searchResults: 'Nalezeno {{count}} pro „{{query}}“ ve všech složkách',
    searchNoResults: 'Tomuto názvu neodpovídá nic v žádné složce.',
    clearSearch: 'Zrušit hledání',
    searchImagesPlaceholder: 'Hledat obrázky podle názvu...',
    sortBy: 'Řadit podle',
    name: 'Název',
    lastChange: 'Poslední změna',
    status: 'Stav',
    stats: {
      totalProjects: 'Celkem projektů',
      totalProjectsDesc: 'Aktivní studie',
      processedImages: 'Zpracované obrázky',
      processedImagesDesc: 'Úspěšně segmentovány',
      uploadedToday: 'Nahrané dnes',
      uploadedTodayDesc: 'Mikroskopické snímky',
      storageUsed: 'Využité úložiště',
      totalSpaceUsed: 'Celkem využitého místa',
      averagePerImage: '~{{size}} MB na obrázek',
      loadFailed:
        'Statistiky se nepodařilo načíst. Zkuste stránku načíst znovu.',
    },
    completed: 'Dokončeno',
    processing: 'Zpracování',
    pending: 'Čekající',
    failed: 'Selhalo',
    storageUsed: 'Využité úložiště',
  },
  projects: {
    createProject: 'Vytvořit nový projekt',
    createProjectDesc:
      'Přidat nový projekt pro organizaci vašich mikroskopických snímků a analýz.',
    projectType: 'Typ projektu',
    selectProjectType: 'Vyberte typ projektu…',
    renameProject: 'Přejmenovat projekt',
    projectRenamed: 'Projekt přejmenován',
    projectRenameFailed: 'Projekt se nepodařilo přejmenovat',
    projectTypeUpdated: 'Typ projektu byl aktualizován',
    failedToUpdateProject: 'Nepodařilo se aktualizovat projekt',
    changeProjectType: 'Změnit typ projektu',
    pixelSize: 'Velikost pixelu (µm/px)',
    pixelSizeUnset: 'nenastaveno',
    pixelSizeHint:
      'Snímky mezi 0,64 a 2,56 µm/px se převzorkují na 1,28 µm/px, při kterých byl model rozpadu sféroidů ověřen; ostatní se segmentují tak, jak byly nahrány, a snímky 2048 × 2048 při 1,28 µm/px nepotřebují nic. Platí pro nové segmentace.',
    pixelSizeHintFilopodia:
      'MEDUSA převzorkuje každý snímek na 0,0968 µm/px, na kterých byla natrénována. Film, jehož TIFF velikost pixelu obsahuje, ji použije u každého snímku; tato hodnota je záloha. Snímky bez velikosti pixelu se nesegmentují.',
    pixelSizeInvalid:
      'Zadejte velikost pixelu mezi {{min}} a {{max}} µm/px, nebo pole nechte prázdné.',
    pixelSizeUpdated: 'Velikost pixelu uložena; platí pro nové segmentace',
    pixelSizeUpdateFailed: 'Velikost pixelu se nepodařilo uložit',
    typeChangeSegmentationsWarning:
      '{{count}} existujících segmentací nemusí odpovídat exportnímu formátu "{{type}}". Re-segmentujte pro aktualizaci metrik.',
    verified: 'Ověřeno',
    toggleVerified: 'Přepnout ověření',
    projectVerified: 'Projekt byl označen jako ověřený',
    projectUnverified: 'Označení ověření projektu bylo zrušeno',
    failedToUpdateVerified: 'Nepodařilo se aktualizovat stav ověření',
    types: {
      spheroid: 'Sféroidy (standardní)',
      spheroid_invasive: 'Rozprsknuté sféroidy',
      wound: 'Hojení ran',
      sperm: 'Spermie',
      microtubules: 'Mikrotubuly',
      microcapsule: 'Mikrokapsle',
      neurite: 'Neurity a somata',
      filopodia: 'MEDUSA',
    },
    projectNamePlaceholder: 'např. Buňky HeLa, destička 3',
    projectDescPlaceholder:
      'např. Screening rezistence na léčiva, 48h časosběr',
    creatingProject: 'Vytváření...',
    duplicateProject: 'Duplikovat',
    shareProject: 'Sdílet',
    deleteProject: 'Smazat',
    openProject: 'Otevřít projekt',
    confirmDelete: 'Opravdu chcete tento projekt smazat?',
    projectCreated: 'Projekt byl úspěšně vytvořen',
    projectDeleted: 'Projekt byl úspěšně smazán',
    viewProject: 'Zobrazit projekt',
    projectImages: 'Obrázky projektu',
    noProjects: 'Žádné projekty nebyly nalezeny',
    imageDeleted: 'Obrázek byl odstraněn',
    deleteImageError: 'Nepodařilo se odstranit obrázek',
    deleteImageFailed: 'Odstranění obrázku selhalo',
    imagesQueuedForSegmentation:
      '{{count}} obrázků přidáno do fronty pro segmentaci',
    imageQueuedForResegmentation: 'Obrázek přidán do fronty pro re-segmentaci',
    errorAddingToQueue: 'Chyba při přidávání obrázků do fronty',
    imageAlreadyProcessing: 'Obrázek je již zpracováván',
    processImageFailed: 'Nepodařilo se zpracovat obrázek',
    selected: '{{count}} obrázek vybrán',
    deleteSelected: 'Smazat vybrané',
    segmentationCompleted: 'Segmentace dokončena pro obrázek',
    segmentationFailed: 'Segmentace selhala',
    segmentationStarted: 'Segmentace byla zahájena',
    segmentationCompleteWithCount:
      'Segmentace dokončena! Nalezeno {{count}} objektů',
    failedToLoadProjects: 'Nepodařilo se načíst projekty',
    projectNameRequired: 'Zadejte prosím název projektu',
    mustBeLoggedIn: 'Pro vytvoření projektu se musíte přihlásit',
    failedToCreateProject: 'Nepodařilo se vytvořit projekt',
    serverResponseInvalid: 'Odpověď serveru byla neplatná',
    projectCreatedDesc: '"{{name}}" je připraven pro obrázky',
    descriptionOptional: 'Popis (volitelný)',
    noDescriptionProvided: 'Nebyl poskytnut žádný popis',
    deleteDialog: {
      title: 'Potvrdit smazání',
      description:
        'Opravdu chcete smazat {{count}} vybraných obrázků? Tuto akci nelze vrátit zpět.',
    },
    deleteProjectDialog: {
      title: 'Smazat projekt?',
      description:
        'Smazat „{{name}}“ se všemi obrázky a segmentacemi? Tuto akci nelze vrátit zpět.',
    },
    deleteImageDialog: {
      title: 'Smazat obrázek?',
      description:
        'Smazat „{{name}}“ i s jeho segmentací? Tuto akci nelze vrátit zpět.',
      videoTitle: 'Smazat video?',
      videoDescription:
        'Smazat video „{{name}}“ se všemi snímky a jejich segmentacemi? Tuto akci nelze vrátit zpět.',
    },
    selectProject: 'Vybrat projekt',
    projectSelection: 'Výběr projektu',
    selectProjectHeader: 'Vybrat projekt',
  },
  errors: {
    noProjectOrUser:
      'Není vybrán žádný projekt nebo uživatel. Vyberte prosím projekt ze seznamu.',
    unknown: 'Nastala neočekávaná chyba. Zkuste prosím akci opakovat.',
    network:
      'Nelze se připojit k serveru. Zkontrolujte své internetové připojení a zkuste to znovu.',
    unauthorized: 'Vaše přihlášení vypršelo. Přihlaste se prosím znovu.',
    forbidden:
      'K této akci nemáte oprávnění. Kontaktujte správce, pokud si myslíte, že je to chyba.',
    notFound: 'Požadovaný obsah nebyl nalezen. Možná byl smazán nebo přesunut.',
    conflict:
      'Tento email je již zaregistrován. Zkuste se přihlásit nebo použijte jiný email.',
    invalidCredentials:
      'Nesprávný email nebo heslo. Zkontrolujte své přihlašovací údaje.',
    validation:
      'Zadané údaje nejsou správné. Zkontrolujte formulář a opravte chyby.',
    general: 'Něco se pokazilo. Zkuste to prosím znovu za chvíli.',
    server: 'Server je momentálně nedostupný. Zkuste to prosím později.',
    timeout:
      'Požadavek trval příliš dlouho. Zkontrolujte připojení a zkuste to znovu.',
    sessionExpired:
      'Vaše přihlášení vypršelo. Pro pokračování se prosím přihlaste znovu.',
    tooManyRequests:
      'Příliš mnoho požadavků. Počkejte prosím chvíli a zkuste to znovu.',
    serverUnavailable:
      'Služba je dočasně nedostupná. Zkuste to prosím za několik minut.',
    clientError:
      'Chyba v požadavku. Zkontrolujte zadané údaje a zkuste to znovu.',
    emailAlreadyExists:
      'Tento email je již zaregistrován. Zkuste se přihlásit nebo použijte jiný email.',
    validationErrors: {
      projectNameRequired: 'Zadejte prosím název projektu',
      projectTypeRequired: 'Zvolte typ projektu',
      loginRequired: 'Pro vytvoření projektu se musíte přihlásit',
      emailRequired: 'E-mail je povinný',
      passwordRequired: 'Heslo je povinné',
      invalidEmail: 'Zadejte prosím platnou e-mailovou adresu',
      passwordTooShort: 'Heslo musí mít alespoň 6 znaků',
      passwordsDoNotMatch: 'Hesla se neshodují',
      confirmationRequired: 'Potvrďte prosím svou akci',
      fieldRequired: 'Toto pole je povinné',
    },
    operations: {
      loadProject:
        'Nepodařilo se načíst projekt. Zkontrolujte připojení a zkuste to znovu.',
      saveProject:
        'Nepodařilo se uložit změny projektu. Zkuste to prosím znovu.',
      uploadImage:
        'Nepodařilo se nahrát obrázek. Zkontrolujte formát a velikost souboru.',
      deleteImage:
        'Nelze smazat obrázek. Zkuste obnovit stránku a opakovat akci.',
      processImage:
        'Zpracování obrázku selhalo. Zkuste jiný obrázek nebo kontaktujte podporu.',
      segmentation:
        'Segmentace selhala. Zkuste použít jiný model nebo upravit nastavení.',
      export: 'Export dat selhal. Zkontrolujte, zda jsou data k dispozici.',
      login: 'Přihlášení selhalo. Zkontrolujte email a heslo.',
      logout: 'Odhlášení selhalo. Zkuste zavřít prohlížeč.',
      register: 'Registrace selhala. Tento email možná již používá někdo jiný.',
      updateProfile:
        'Nepodařilo se aktualizovat profil. Zkontrolujte zadané údaje.',
      changePassword:
        'Nepodařilo se změnit heslo. Zkontrolujte současné heslo.',
      deleteAccount:
        'Nepodařilo se smazat účet. Kontaktujte podporu pro pomoc.',
      resetPassword:
        'Reset hesla selhal. Zkontrolujte zadanou emailovou adresu.',
      updateConsent:
        'Nepodařilo se aktualizovat nastavení souhlasu. Zkuste to prosím znovu.',
      unshareProject: 'Nepodařilo se odebrat projekt ze sdílených projektů',
      deleteProject: 'Nepodařilo se smazat projekt',
    },
    deleteImages: 'Nepodařilo se smazat vybrané obrázky',
    deleteAnnotations: 'Nepodařilo se smazat anotace',
    contexts: {
      dashboard: 'Chyba dashboardu',
      project: 'Chyba projektu',
      image: 'Chyba obrázku',
      segmentation: 'Chyba segmentace',
      export: 'Chyba exportu',
      auth: 'Chyba autentifikace',
      profile: 'Chyba profilu',
      settings: 'Chyba nastavení',
    },
  },
  images: {
    uploadImages: 'Nahrát obrázky nebo videa',
    dragDrop: 'Přetáhněte obrázky nebo videa sem',
    clickToSelect: 'nebo klikněte pro výběr souborů',
    acceptedFormats:
      'Obrázky: JPEG, PNG, TIFF, BMP (max 20 MB) — Videa: MP4, AVI, MOV, MKV, WebM, ND2, multi-page TIFF (max 100 GB)',
    uploadProgress: 'Průběh nahrávání',
    readyToUpload: 'Připraveno k nahrání',
    uploadingTo: 'Nahrávání do',
    currentProject: 'Aktuální projekt',
    autoSegment: 'Automatická segmentace obrázků po nahrání',
    uploadCompleted: 'Nahrávání dokončeno',
    uploadFailed: 'Nahrávání selhalo',
    imagesUploaded: 'Obrázky byly úspěšně nahrány',
    imagesFailed: 'Nahrávání obrázků selhalo',
    viewAnalyses: 'Zobrazit analýzy',
    noAnalysesYet: 'Zatím žádné analýzy',
    runAnalysis: 'Spustit analýzu',
    viewResults: 'Zobrazit výsledky',
    dropImagesHere: 'Přetáhněte soubory sem...',
    selectProjectFirst: 'Nejprve vyberte projekt',
    registerChannels: {
      promptTitle: 'Registrovat kanály?',
      help: 'Při nahrání opraví malé posuny mezi kanály zarovnáním každého k prvnímu (pouze translace).',
      confirm: 'Registrovat a nahrát',
      decline: 'Nahrát bez registrace',
      confirmNext: 'Registrovat',
      declineNext: 'Neregistrovat',
    },
    flatField: {
      promptTitle: 'Opravit nerovnoměrné osvětlení?',
      help: 'TIRF osvětlení je uprostřed zorného pole silnější než na okrajích, takže stejný mikrotubulus vypadá ve středu jasnější. Když zvolíte ano, opraví se při nahrání přímo snímky: editor, segmentace, kymografy i exportované intenzity pak pracují s opravenými snímky. Později to vypnout nejde; původní data zůstávají uložená tak, jak byla nasnímaná. K opravě je potřeba snímek fluorescenčního roztoku pořízený se stejným objektivem, laserem, úhlem TIRF a zvětšením, na stejné části čipu kamery jako video, nebo na větší, pokud jsou oba soubory .nd2. Samotné video jako referenci použít nejde: surový TIRF snímek je převážně offset kamery, takže vypadá rovnoměrně, i když osvětlení rovnoměrné není.',
      decline: 'Ne, nahrát bez opravy',
      confirm: 'Ano, opravit snímky',
      upload: 'Opravit a nahrát',
      pick: 'Vybrat referenční soubory',
      pickHint:
        'Pro každý fluorescenční kanál jeden soubor .nd2 nebo .tif s fluorescenčním roztokem, přiřazený podle laserové linky (např. 488) nebo vlnové délky. Jednokanálový .tif nese linku v názvu souboru (InSol 488.tif). IRM se nikdy neopravuje.',
      remove: 'Odebrat {{name}}',
      needReference:
        'Vyberte referenční soubor, nebo se vraťte zpět a nahrajte video bez opravy.',
      stillImages:
        'Opravují se jen videa a stacky (.nd2, vícestránkový .tif); jednotlivé obrázky se nahrají beze změny.',
      tooLarge:
        'Soubor {{name}} je větší než 1 GB; reference s roztokem má obvykle jen několik snímků.',
      tooMany: 'Nejvýše {{max}} referenčních souborů.',
      wrongType: '{{name}}: reference musí být soubor .nd2 nebo .tif.',
      applied:
        '{{file}}: snímky kanálů {{channels}} jsou opravené na nerovnoměrné osvětlení.',
      notApplied:
        '{{file}}: snímky kanálu {{channel}} se na nerovnoměrné osvětlení neopravily a zůstávají tak, jak byly nasnímané, {{reason}}.',
      nothingToCorrect:
        '{{file}}: na nerovnoměrné osvětlení se nic neopravilo, soubor neobsahuje fluorescenční kanál videa.',
      reason: {
        noReference:
          'neodpovídá mu žádný referenční soubor (uveďte laserovou linku v názvu kanálu, u jednokanálového souboru stačí v názvu souboru, např. 488)',
        ambiguous:
          'odpovídá mu víc referencí: nahrajte pro jeho laserovou linku jediný snímek roztoku',
        unreadable: 'referenční soubor nešlo přečíst',
        sizeMismatch: 'reference má jinou velikost snímku',
        otherSetup:
          'reference byla pořízena jinou kamerou, v jiném režimu kamery, s jiným zvětšením nebo na části čipu, která video nepokrývá',
        unsupportedData: 'jeho snímky nejsou surové hodnoty z kamery',
        noPlanes: 'chybí snímek, ze kterého by šel odhadnout offset kamery',
        weakReference:
          'reference je proti pozadí videa na spolehlivý profil příliš tmavá',
        badFit:
          'z reference není vidět jasný profil osvětlení (není to snímek vzorku místo roztoku?)',
        otherLine: 'referenční soubor je z jiné laserové linky',
        irmChannel: 'soubor ho zaznamenal na světelné cestě IRM',
        lineConflict:
          'název kanálu a laserová linka uložená v souboru si odporují',
        notSmooth: 'reference není hladká (bublina, okraj nebo nečistota)',
        saturated: 'reference je saturovaná (přeexponovaná)',
        offsetMismatch: 'reference byla pořízena s jiným nastavením kamery',
        other: 'opravu se nepodařilo provést',
      },
      timeApart:
        '{{file}}: reference pro kanál {{channel}} byla pořízena {{hours}} h od videa. Pokud se mikroskop mezitím seřizoval, pořiďte novou.',
      otherAngle:
        '{{file}}: reference pro kanál {{channel}} byla pořízena při jiném úhlu TIRF (reference {{reference}}, video {{video}}), světlo na ni proto může dopadat jinak. Pro spolehlivou opravu pořiďte snímek roztoku při úhlu videa.',
      levelUncertain:
        '{{file}}: kanál {{channel}} je opravený, ale video má málo tmavého pozadí, ze kterého by šla určit úroveň bez světla, takže tmavá místa se mohou lišit o několik jednotek.',
    },
    projectRequired: 'Před nahráním obrázků musíte vybrat projekt',
    pending: 'Čekající',
    uploading: 'Nahrávání',
    processing: 'Zpracování',
    complete: 'Dokončeno',
    error: 'Chyba',
    imageDeleted: 'Obrázek byl úspěšně smazán',
    deleteImageFailed: 'Smazání obrázku selhalo',
    deleteImageError: 'Chyba při mazání obrázku',
    imageAlreadyProcessing: 'Obrázek se již zpracovává',
    processImageFailed: 'Zpracování obrázku selhalo',
    upload: {
      inProgress:
        'Nahrávání probíhá. Můžete pokračovat v práci — průběh sledujte v pravém dolním rohu.',
      uploading: 'Nahrávání {{success}}/{{total}} souborů',
      completed: '{{count}} souborů úspěšně nahráno',
      completedWithFailures: '{{success}} nahráno, {{failed}} selhalo',
      failed: 'Nahrávání selhalo',
      cancelled: 'Nahrávání zrušeno',
      cancelButton: 'Zrušit nahrávání',
      preparing: 'Příprava nahrávání {{count}} souborů...',
      /** Status line under the upload bar. Composed as a KEY in the
       *  upload state machine (which lives outside LanguageProvider and
       *  therefore cannot translate) and rendered here. */
      op: {
        interrupted: 'Nahrávání přerušeno obnovením stránky',
        uploadingFile: 'Nahrávání ({{index}}/{{total}})',
        processingFile: 'Zpracování ({{index}}/{{total}})',
        completedSummary:
          'Nahrávání dokončeno: {{success}} úspěšně, {{failed}} selhalo',
        preparing: 'Příprava nahrávání {{count}} souborů...',
        uploadingVideo: 'Nahrávání videa {{index}}/{{total}}',
        processingOnServer: 'Zpracování na serveru',
        uploadedWithFailures: '{{uploaded}} nahráno, {{failed}} selhalo',
        uploadedOk: '{{count}} souborů úspěšně nahráno',
        uploadingFiles: 'Nahrávání {{count}} souborů...',
        countUploaded: '{{count}} nahráno',
        countFailed: '{{count}} selhalo',
        countCancelled: '{{count}} zrušeno',
        noFiles: 'nezpracovány žádné soubory',
        retryingChunk: 'Opakování části {{index}} (pokus {{attempt}})',
        processingChunk: 'Zpracování části {{index}} z {{total}}',
        chunksDone: 'Dokončeno {{done}} z {{total}} částí',
        uploadingChunk: 'Nahrávání části {{index}} z {{total}}',
        persistingOriginal: 'Ukládání originálu',
        extractingFramesStart: 'Extrahování snímků',
        extractingFrames: 'Extrahování snímků {{current}}/{{total}}',
        extractingFramesPct: 'Extrahování snímků ({{percent}} %)',
        correctingDrift: 'Korekce posunu snímku',
        correctingDriftPosition:
          'Korekce posunu snímku (pozice {{index}}/{{total}})',
        position: 'Pozice {{index}}/{{total}}',
        generatingThumbnail: 'Generování náhledu',
        flatField: 'Oprava nerovnoměrného osvětlení',
        persistingPositions: 'Ukládání pozic',
        videoReady: 'Video připraveno',
      },
      alreadyInProgress: 'Pro tento projekt již probíhá nahrávání',
      remaining: '~{{time}} zbývá',
      project: 'Projekt:',
      view: 'Zobrazit',
      filesProgress: '{{success}} z {{total}} souborů ({{percent}} %)',
      chunkProgress: 'Část {{current}}/{{total}}',
    },
  },
  specimens: {
    preview: {
      byModel:
        'Skutečné snímky, které tento model segmentoval, i s obrysy, jež vrátil.',
      byType:
        'Skutečné snímky z projektů tohoto typu se segmentací, kterou vytvořil jejich model.',
      alt: 'Ukázkový snímek typu {{type}} se segmentací od modelu {{model}}.',
    },
  },
  settings: {
    pageTitle: 'Nastavení',
    profile: 'Profil',
    account: 'Účet',
    manageSettings: 'Spravujte své nastavení účtu',
    appearance: 'Vzhled',
    api: 'API',
    apiKeys: {
      title: 'API klíče',
      description:
        'API klíče umožňují skriptům a dalším programům používat SpheroSeg vaším jménem přes veřejné API. Klíč funguje pouze pro API: nelze se jím přihlásit do aplikace, měnit účet ani spravovat jiné klíče.',
      createTitle: 'Vytvořit klíč',
      nameLabel: 'Název',
      namePlaceholder: 'např. Analytická pipeline',
      expiryLabel: 'Platnost',
      expiryNever: 'Bez omezení',
      expiryDays: '{{days}} dní',
      create: 'Vytvořit klíč',
      creating: 'Vytvářím…',
      createdTitle: 'Váš nový API klíč',
      createdWarning:
        'Zkopírujte si ho hned. Ukládá se pouze otisk klíče, takže ho už nebude možné zobrazit.',
      copy: 'Kopírovat',
      copied: 'Zkopírováno do schránky',
      copyFailed:
        'Kopírování se nezdařilo. Označte klíč a zkopírujte ho ručně.',
      done: 'Mám ho uložený',
      listTitle: 'Vaše klíče',
      empty: 'Zatím nemáte žádné API klíče.',
      colName: 'Název',
      colKey: 'Klíč',
      colCreated: 'Vytvořen',
      colLastUsed: 'Naposledy použit',
      colExpires: 'Platnost do',
      neverUsed: 'Nikdy',
      noExpiry: 'Bez omezení',
      expired: 'Vypršel',
      revoke: 'Zrušit',
      revokeTitle: 'Zrušit tento klíč?',
      revokeDescription:
        'Vše, co používá klíč „{{name}}“, přestane okamžitě fungovat. Tuto akci nelze vrátit.',
      revoked: 'API klíč byl zrušen',
      loadFailed: 'API klíče se nepodařilo načíst',
      createFailed: 'API klíč se nepodařilo vytvořit',
      revokeFailed: 'API klíč se nepodařilo zrušit',
      limitReached:
        'Dosáhli jste limitu {{max}} klíčů. Zrušte některý, který už nepoužíváte.',
      impersonationForbidden:
        'Při impersonaci uživatele nelze API klíče vytvářet ani rušit.',
      usageTitle: 'Použití klíče',
      usageDescription:
        'Klíč posílejte v hlavičce Authorization každého požadavku:',
    },
    themeSettings: 'Nastavení motivu',
    systemDefault: 'Systémové výchozí',
    languageSettings: 'Nastavení jazyka',
    selectLanguage: 'Vyberte jazyk',
    accountSettings: 'Nastavení účtu',
    notificationSettings: 'Nastavení oznámení',
    emailNotifications: 'E-mailová oznámení',
    pushNotifications: 'Push oznámení',
    profileSettings: 'Nastavení profilu',
    profileUpdated: 'Profil byl úspěšně aktualizován',
    profileUpdateFailed: 'Aktualizace profilu selhala',
    saveChanges: 'Uložit změny',
    savingChanges: 'Ukládání změn...',
    notifications: {
      projectUpdates: 'Aktualizace projektů',
      analysisCompleted: 'Analýza dokončena',
      newFeatures: 'Nové funkce',
      marketingEmails: 'Marketingové e-maily',
      billing: 'Oznámení o fakturaci',
    },
    modelSelection: {
      models: {
        hrnet: {
          name: 'HRNet',
          description: 'Rychlý a efektivní model pro segmentaci v reálném čase',
        },
        cbam: {
          name: 'CBAM-ResUNet',
          description: 'Přesný segmentační model s mechanismy pozornosti',
        },
        unet_spherohq: {
          name: 'UNet (SpheroHQ)',
          description:
            'Nejlepší výkon na datové sadě SpheroHQ - optimalizováno pro segmentaci sféroidů s vyváženou rychlostí a přesností (~0.25s/obr., 10 obr./s)',
        },
        spheroid_disintegration: {
          name: 'Rozpad sféroidů',
          description:
            'UNet++ s enkodérem EfficientNet-B5 — 3třídová segmentace (pozadí / korona / husté jádro) rozpadajících se sféroidů; jádro predikuje přímo, protože se k němu vztahuje podíl mimo jádro i Disintegration Index (~0.7s/snímek)',
        },
        segformer: {
          name: 'SegFormer',
          description:
            'Model založený na transformeru (SegFormer-B0) pro sféroidy ve světlém poli — nejvyšší přesnost (93% IoU) a velmi rychlý (~13 ms/snímek)',
        },
        mamba_unet: {
          name: 'Mamba-UNet',
          description:
            'U-Net s obousměrným Mamba (state-space) bottleneckem — nejlepší robustnost na snímcích mimo trénovací distribuci (neznámá optika, léčené vzorky, neobvyklé morfologie)',
        },
        sperm: {
          name: 'Morfologie spermií',
          description:
            'Model morfologie spermií s extrakcí kostry pro měření hlavy, středního dílu a bičíku',
        },
        sperm_2part: {
          name: 'Morfologie spermií (hlavička + bičík)',
          description:
            'Dvoudílný model spermií: měří hlavičku a bičík, bez samostatného středního dílu',
        },
        wound: {
          name: 'Hojení ran (scratch assay)',
          description:
            'U-Net s enkodérem MiT-B5 (SegFormer) pro binární segmentaci ran v mikroskopii scratch-assay (~32 ms na A5000, 90% IoU na externí testovací sadě)',
        },
        microtubule: {
          name: 'Mikrotubuly (ResEnc-M + zakřivený instancer)',
          description:
            'Instanční segmentace mikrotubulů pro IRM časosběrná videa. Síť nnU-Net ResEnc-M předpoví popředí vláken a instancer je rozdělí na jednotlivé centerline, přičemž každé křížení řeší pod tvrdou mezí zakřivení 0,25 rad/px. Trénováno výhradně na syntetických snímcích — bez lidských anotací. ~0,6–2,5 s/frame; jediný model v platformě s nativním polyline výstupem.',
        },
        microcapsule: {
          name: 'Microcapsule',
          description:
            'Instanční segmentace mikrokapsulí (kulatých objektů) v mikroskopii světlého pole. Kompaktní U-Net destilovaný z Meta SAM 3 vrací jednu čistou hranici plného rozlišení na kapsuli a odděluje se dotýkající kapsule pomocí watershedu; kapsule přesahující okraj snímku jsou vyloučeny z metrik (plocha, obvod, kompaktnost).',
        },
        neurite_soma: {
          name: 'Neurit / Soma (nnU-Net ResEnc-M)',
          description:
            'Dvoutřídní sémantická segmentace neuronů ve fluorescenční mikroskopii — neurit (výběžky) a soma (tělo buňky) — pouze z tubulinového kanálu. nnU-Net v2 ResEnc-M, ansámbl 3 foldů se zrcadlovou TTA a topologickým členem clDice pro třídu neurit. Dice na testovací sadě 0,832 neurit / 0,915 soma.',
        },
        neurite_soma_merged: {
          name: 'Neurit / Soma – nnU-Net (sloučené kanály)',
          description:
            'Dvoutřídní sémantická segmentace neuronů — neurit a soma — pro fluorescenční snímky, na nichž je buňka vidět až po spojení několika kanálů. Kanály zaškrtnete před segmentací; každý se normalizuje na vlastní šum a sloučí se do jednoho šedotónového obrazu, který segmentuje ansámbl 4 foldů nnU-Net v2 ResEnc-M. Dice na držených snímcích 0,843 neurit / 0,879 soma. Při slabém barvení najde jen část neuritů a často žádná somata, proto takové snímky zkontrolujte v editoru.',
        },
        neurite_soma_classical: {
          name: 'Neurit / Soma – klasický (sloučené kanály)',
          description:
            'Klasická segmentace neuritů a somat bez trénování, určená pro fluorescenční snímky, na nichž je buňka vidět až po spojení několika kanálů. Kanály zaškrtnete před segmentací; každý se normalizuje na vlastní šum a sloučí se do jednoho obrazu ve stupních šedi. Neurity hledá Meijeringův hřebenový filtr, somata test šířky a tvaru. Běží na CPU, zhruba sekundu na snímek 1024 × 1024. Slabá, rozplizlá somata najde jen někdy — zkontrolujte je v editoru.',
        },
        medusa: {
          name: 'MEDUSA (filopodia)',
          description: 'Segmentace a sledování filopodií (omezený přístup)',
        },
      },
    },
    detectHoles: 'Detekce Děr',
    detectHolesDescription:
      'Povolit detekci vnitřních struktur a děr uvnitř buněk',
    modelSelected: 'Model úspěšně vybrán',
    modelSettingsSaved: 'Nastavení modelu úspěšně uloženo',
    modelSize: {
      small: 'Malý',
      medium: 'Střední',
      large: 'Velký',
    },
    modelDescription: {
      hrnet:
        'Vyvážený model s dobrou rychlostí a kvalitou (E2E ~309ms, 4.9 obr/s)',
      cbam_resunet:
        'Nejpřesnější segmentace s mechanismy pozornosti (E2E ~482ms, 2.7 obr/s)',
      unet_spherohq:
        'Nejrychlejší model po optimalizacích! Výborný pro zpracování v reálném čase (E2E ~286ms, 5.5 obr/s)',
      spheroid_disintegration:
        'Model UNet++ / EfficientNet-B5, 3 třídy (pozadí / korona / jádro) pro rozpadající se sféroidy; husté jádro predikuje přímo, protože se k němu vztahuje podíl mimo jádro i Disintegration Index (30.7M parametrů)',
      segformer:
        'Model SegFormer-B0 založený na transformeru, trénovaný na datasetu SpheroMix. Nejvyšší přesnost segmentace sféroidů v platformě (93% IoU) a zároveň nejmenší a nejrychlejší model (~13 ms/snímek).',
      mamba_unet:
        'U-Net s obousměrným Mamba (state-space) bottleneckem (90,75M parametrů). Nejlepší generalizace mimo distribuci v platformě (HTS-Seg IoU 0,587) — určený pro externí laboratoře, neznámou optiku, léčené vzorky a neobvyklé morfologie sféroidů.',
      sperm:
        'Model morfologie spermií s extrakcí kostry pro měření hlavy, středního dílu a bičíku',
      sperm_2part:
        'Dvoudílný model spermií (hlavička + bičík, bez středního dílu). Stejná architektura jako Morfologie spermií, doladěná na spermiích anotovaných jen jako hlavička a bičík.',
      wound:
        'U-Net + MiT-B5 (SegFormer enkodér) model pro segmentaci ran v mikroskopii scratch-assay. Jedna binární oblast rány na snímek; ideální pro časové řady hojení.',
      microtubule:
        'Instanční segmentace mikrotubulů pro IRM mikroskopii. Síť nnU-Net ResEnc-M, instancer s mezí zakřivení, nativní polyline výstup s geometrickým cross-frame trackingem.',
      microcapsule:
        'Kompaktní U-Net (destilovaný z Meta SAM 3) pro instanční segmentaci mikrokapsulí — plocha, obvod a kompaktnost každé kapsule; kapsule přesahující okraj snímku jsou vyloučeny z metrik.',
      neurite_soma:
        'nnU-Net v2 ResEnc-M (2D, ansámbl 3 foldů) pro segmentaci neuritů a somat ve fluorescenční mikroskopii. Čte tubulinový kanál; Dice na testovací sadě 0,832 neurit / 0,915 soma. Trénováno na konfokálních datech Leica při ~0,180 µm/px — u jiné velikosti pixelu ověřte počty somat.',
      neurite_soma_merged:
        'nnU-Net v2 ResEnc-M (2D, ansámbl 4 foldů) pro segmentaci neuritů a somat na fluorescenčních snímcích sloučených z několika kanálů: kanály zaškrtnete, každý se normalizuje na vlastní šum pozadí a sloučí se do jednoho šedotónového obrazu. Dice na držených snímcích 0,843 neurit / 0,879 soma, na 15 ručně opravených snímcích ze čtyř jamek při asi 0,18 µm/px. Při slabém barvení najde jen část neuritů a často žádná somata, proto takové snímky zkontrolujte v editoru.',
      neurite_soma_classical:
        'Klasická segmentace neuritů a somat bez neuronové sítě a bez vah (Meijeringův hřebenový filtr a tvarová pravidla; jen CPU, asi 1,3 s na snímek 1024 × 1024). Pro fluorescenční snímky, na nichž je buňka vidět až po spojení několika kanálů: zaškrtnete kanály, každý se normalizuje na vlastní šum pozadí a sloučí se do jednoho obrazu ve stupních šedi. Slabá, rozplizlá somata najde jen někdy — zkontrolujte je v editoru.',
      medusa: 'Segmentace a sledování filopodií (omezený přístup)',
    },
    dataUsageTitle: 'Použití dat a soukromí',
    dataUsageDescription:
      'Kontrola použití vašich dat pro strojové učení a výzkum',
    allowMLTraining: {
      label: 'Povolit trénování ML modelů',
      description:
        'Povolit použití vašich dat pro trénování a zlepšování našich segmentačních modelů',
    },
    consent: {
      privacyNotice:
        'Vaše soukromí je pro nás důležité. Tato nastavení řídí, jak mohou být vaše nahrané obrázky a segmentační data použity ke zlepšení našich ML modelů. Tyto preference můžete kdykoli změnit.',
      dataUsageNote:
        'Data od uživatelů, kteří se odhlásili, nebudou zahrnuta do žádných tréninkových procesů.',
      algorithmImprovement: {
        label: 'Vylepšení algoritmů',
        description: 'Použít data pro zvýšení přesnosti a rychlosti segmentace',
      },
      featureDevelopment: {
        label: 'Vývoj funkcí',
        description: 'Pomoci vyvinout nové funkce a schopnosti',
      },
      lastUpdated: 'Naposledy aktualizováno',
      savePreferences: 'Uložit preference souhlasu',
      savingPreferences: 'Ukládání...',
    },
    cancel: 'Zrušit',
    deleting: 'Mazání...',
    deleteAccount: 'Smazat účet',
    accountDeleted: 'Účet byl úspěšně smazán',
    deleteAccountError: 'Nepodařilo se smazat účet',
    deleteAccountDialog: {
      title: 'Smazat účet',
      description:
        'Tuto akci nelze vrátit zpět. Tímto trvale smažete svůj účet a odstraníte všechna svá data z našich serverů.',
      whatWillBeDeleted: 'Co bude smazáno:',
      deleteItems: {
        account: 'Váš uživatelský účet a profil',
        projects: 'Všechny vaše projekty a obrázky',
        segmentation: 'Všechna data segmentace a výsledky',
        settings: 'Nastavení účtu a preference',
      },
      confirmationLabel: 'Pro potvrzení prosím napište {email}:',
      confirmationPlaceholder: '{email}',
      passwordLabel: 'Zadejte své heslo:',
      wrongCredentials: 'E-mail nebo heslo nesouhlasí',
    },
    personal: 'Osobní informace',
    fullName: 'Celé jméno',
    organization: 'Organizace',
    department: 'Oddělení',
    publicProfile: 'Veřejný profil',
    bio: 'Biografie',
    makeProfileVisible: 'Učinit můj profil viditelným pro ostatní výzkumníky',
    dangerZone: 'Nebezpečná zóna',
    deleteAccountWarning:
      'Jakmile svůj účet smažete, není cesty zpět. Všechna vaše data budou trvale smazána.',
    currentPassword: 'Současné heslo',
    newPassword: 'Nové heslo',
    confirmNewPassword: 'Potvrdit nové heslo',
    fillAllFields: 'Prosím vyplňte všechna povinná pole',
    passwordsDoNotMatch: 'Hesla se neshodují',
    passwordTooShort: 'Heslo musí mít alespoň 6 znaků',
    passwordChanged: 'Heslo bylo úspěšně změněno',
    passwordsMatch: 'Hesla se shodují',
    changingPassword: 'Měním heslo...',
    changePassword: 'Změnit heslo',
    languageUpdated: 'Jazyk byl úspěšně aktualizován',
    themeUpdated: 'Motiv byl úspěšně aktualizován',
    appearanceDescription: 'Přizpůsobte vzhled aplikace',
    language: 'Jazyk',
    languageDescription: 'Vyberte svůj preferovaný jazyk',
    theme: 'Motiv',
    themeDescription: 'Vyberte světlý, tmavý nebo systémový motiv',
    light: 'Světlý',
    dark: 'Tmavý',
    system: 'Systémový',
  },
  segmentation: {
    // Neurite-only editor controls.
    neurite: {
      setAsSoma: 'Nastavit jako soma',
      setAsNeurite: 'Nastavit jako neurit',
      assignDone:
        'Přiřazeno {{assigned}} neuritů, {{unassigned}} se nepodařilo',
      assignFailed: 'Přiřazení neuritů se nepodařilo',
      somaLabel: 'Soma {{n}}',
      assign: 'Přiřadit neurity k buňkám',
      assignHint:
        'Počítá z polygonů v aktuálním stavu, takže opravy se promítnou.',
      color: {
        label: 'Barva:',
        byClass: 'Třída',
        byCell: 'Buňka',
      },
      unassignedCount: '{{count}} neurit se nepodařilo přiřadit k buňce',
      unassignedCount_other: '{{count}} neuritů se nepodařilo přiřadit k buňce',
    },

    selection: {
      selectAll: 'Vybrat vše',
      deselectAll: 'Zrušit výběr',
      selected: 'Vybráno: {{count}}',
    },
    resizeSidebar: 'Změnit šířku panelu',
    // Shown when the server refuses a save as built on a stale read
    // (409 SEGMENTATION_STALE); see StaleSaveDialog.
    staleSave: {
      title: 'Snímek se mezitím na serveru změnil',
      body: 'Po otevření byl aktualizován – například doběhlo trackování nebo ho uložil někdo jiný. Vaše neuložené úpravy vznikly na předchozí verzi a nelze je uložit přes novou. Načtěte snímek znovu a pokračujte z jeho aktuálního stavu; neuložené úpravy tohoto snímku se zahodí.',
      reload: 'Načíst snímek znovu',
      keepEditing: 'Pokračovat v úpravách',
      leftBehind:
        'Změna snímku, ze kterého jste už odešli, byla odmítnuta: snímek se mezitím na serveru změnil, takže se změna neuložila.',
      reloadedSince:
        'Změna byla odmítnuta, protože se tento snímek mezitím změnil na serveru. Od té doby byl znovu načten, proveďte prosím změnu znovu.',
    },
    propagateToImages: {
      title: 'Propagovat do dalších obrázků: {{count}} mikrotubul(ů)',
      description:
        'Zvolené obrázky dostanou kopii na stejných souřadnicích, vedle toho, co už obsahují; dřívější kopie téhož mikrotubulu se nahradí, originál nikdy. Používejte jen pro obrázky téhož pole, které jsou prostorově zarovnané (registrované); aplikace je nezarovnává. Video dostane kopii na každý snímek. Akci nelze vrátit.',
      empty: 'V projektu nejsou žádné další obrázky.',
      chosen: 'Vybráno {{count}} z {{total}}',
      selectAll: 'Vybrat vše',
      selectNone: 'Zrušit výběr',
      otherSize: 'jiné rozměry',
      busy: 'právě se segmentuje',
      segmented: 'už má segmentaci',
      frames: 'snímků: {{count}}',
      confirm: 'Propagovat (obrázků: {{count}})',
      failed: 'Propagace do dalších obrázků se nezdařila',
      partial:
        'Mikrotubuly jsou teď v {{done}} z {{total}} obrázků. Nikoli, nebo jen zčásti: {{names}}',
      origin: 'Beze změny, protože mikrotubuly pocházejí odtud: {{names}}',
      noChange: 'Není co měnit – zvolené obrázky už tyto tvary mají',
      success: 'Propagováno do obrázků: {{count}}',
    },
    trackOps: {
      propagateSelectedSuccess:
        'Mikrotubuly propagované do dalších snímků: {{count}}',
      propagateSelectedPartial: 'Propagováno {{done}} z {{total}} mikrotubulů',
      deleteSelectedPartial: 'Smazáno {{done}} z {{total}} mikrotubulů',
      propagateSuccess:
        'Mikrotubulus propagován do {{count}} následujících snímků',
      propagateFailed: 'Propagace mikrotubulu selhala',
      propagateSelectedFailed: 'Propagace vybraných mikrotubulů selhala',
      propagateNoChange:
        'Není co měnit – následující snímky už tento tvar mají',
      propagateSelectedNoChange:
        'Není co měnit – následující snímky už tyto tvary mají',
      deleteTrackSuccess: 'Track odstraněn z {{count}} snímků',
      deleteTrackFailed: 'Smazání tracku selhalo',
      deleteManyFrameSuccess:
        'Z tohoto snímku odstraněno {{count}} mikrotubulů; zbytek jejich tracků zůstává',
      deleteManyTrackSuccess:
        'Ze všech snímků videa odstraněno {{count}} mikrotubulů',
      deleteFrameSuccess:
        'Mikrotubulus odstraněn z tohoto snímku; zbytek tracku zůstává',
      deleteFrameFailed: 'Odstranění mikrotubulu z tohoto snímku selhalo',
      deleteScopeUnavailable:
        'Video se ještě načítá — zkuste mikrotubulus smazat za okamžik znovu',
    },
    channelPicker: {
      title: 'Vyberte kanál k segmentaci',
      description:
        'Tento projekt obsahuje snímky videa s více kanály. Vyberte, který kanál se má segmentovat.',
      confirm: 'Segmentovat',
      titleMerge: 'Vyberte kanály ke sloučení a segmentaci',
      descriptionMerge:
        'Zaškrtněte jeden nebo více kanálů. Sloučí se do jednoho obrazu ve stupních šedi a model segmentuje ten. Intenzita se při exportu i tak měří na každém kanálu zvlášť.',
    },
    mode: {
      view: 'Zobrazit a navigovat',
      edit: 'Upravit',
      editVertices: 'Upravit vrcholy',
      moveShape: 'Přesunout tvar',
      addPoints: 'Přidat body',
      create: 'Vytvořit',
      createPolygon: 'Vytvořit polygon',
      createPolyline: 'Vytvořit polylajn',
      slice: 'Rozřezat',
      delete: 'Smazat',
      deletePolygon: 'Smazat polygon',
      erasePolyline: 'Guma',
      assignNeurite: 'Přiřadit k somě',
      unknown: 'Neznámý',
    },
    modeDescription: {
      view: 'Procházet a vybírat polygony',
      edit: 'Přesunout a upravit vrcholy',
      addPoints: 'Přidat body mezi vrcholy',
      create: 'Vytvořit nové polygony',
      createPolyline:
        'Klikněte pro umístění bodů, dvojklikem dokončete polylajn',
      slice: 'Rozdělit polygony čarou',
      delete: 'Odstranit polygony',
    },
    toolbar: {
      mode: 'Režim',
      keyboard: 'Klávesa: {{key}}',
      requiresSelection: 'Vyžaduje výběr polygonu',
      requiresPolygonSelection: 'Vyžaduje výběr polygonu',
      resegment: 'Znovu segmentovat snímek',
      resegmentTooltipModel: 'Model: {{model}} · {{threshold}}',
      resegmentSuccess: 'Snímek byl znovu segmentován',
      resegmentFailed: 'Resegmentace selhala',
      resegmentConfirmTitle: 'Nahradit existující polygony?',
      resegmentConfirmDescription:
        'Spuštění modelu přepíše současnou segmentaci. Ruční úpravy polygonů na tomto snímku budou ztraceny.',
      select: 'Vybrat',
      undoTooltip: 'Zpět (Ctrl+Z)',
      eraserRadius: 'Poloměr gumy',
      eraserRadiusHint:
        'Poloměr gumy v pixelech obrázku. Mění se i klávesami [ a ].',
      undo: 'Zpět',
      redoTooltip: 'Znovu (Ctrl+Y)',
      redo: 'Znovu',
      zoomInTooltip: 'Přiblížit (+)',
      zoomIn: 'Přiblížit',
      zoomOutTooltip: 'Oddálit (-)',
      zoomOut: 'Oddálit',
      resetViewTooltip: 'Resetovat pohled (R)',
      resetView: 'Reset',
      leaveConfirmTitle: 'Uložit změny před odchodem?',
      leaveConfirmDescription:
        'Tento snímek má neuložené změny. Pokud odejdete bez uložení, budou ztraceny.',
      saveAndLeave: 'Uložit a odejít',
      leaveWithoutSaving: 'Odejít bez uložení',
      saveBeforeLeaveFailed:
        'Uložení se nezdařilo. Vaše změny jsou stále zde — zkuste to znovu, nebo odejděte bez uložení.',
      unsavedChanges: 'Neuložené změny',
      saving: 'Ukládání...',
      save: 'Uložit',
      keyboardShortcuts:
        'V: Zobrazit • E: Upravit • M: Přesunout • A: Přidat • N: Nový • S: Rozřezat • D: Smazat',
      nothingToSave: 'Všechny změny uloženy',
      sharedAcrossFrames: 'Uloženo a sdíleno s ostatními snímky ({{count}})',
      sharedElsewhereReload:
        'Uložení jiného snímku změnilo i tento. Vaše neuložené úpravy zůstaly — snímek načtěte znovu, abyste změnu viděli.',
    },
    status: {
      polygons: 'polygonů',
      vertices: 'vrcholů',
      visible: 'viditelných',
      hidden: 'skrytých',
      selected: 'vybrán',
      saved: 'Uloženo',
      unsaved: 'Neuloženo',
      noPolygons: 'Žádné polygony',
      startCreating: 'Začněte vytvářením polygonu',
      polygonList: 'Seznam polygonů',
      external: 'Externí',
      internal: 'Interní',
      polyline: 'Polylajn',
    },
    // Object classes of the neurite/soma model. Deliberately NOT under
    // `sperm.part` — different model, different vocabulary.
    partClass: {
      neurite: 'Neurit',
      soma: 'Soma',
    },
    shortcuts: {
      buttonText: 'Zkratky',
      title: 'Klávesové zkratky',
      dialogTitle: 'Klávesové zkratky',
      footerNote:
        'Tyto zkratky fungují v editoru segmentace pro rychlejší a pohodlnější práci.',

      // Categories
      categories: {
        modes: 'Režimy úprav',
        actions: 'Akce',
        view: 'Ovládání pohledu',
        navigation: 'Navigace',
      },

      // Mode shortcuts
      viewMode: 'Režim zobrazení',
      editVertices: 'Režim úpravy vrcholů',
      addPoints: 'Režim přidávání bodů',
      moveShape: 'Režim přesouvání tvarů',
      createPolygon: 'Vytvořit nový polygon',
      sliceMode: 'Režim řezání',
      deleteMode: 'Režim mazání',
      eraserMode: 'Guma (mikrotubuly)',
      eraserRadius: 'Poloměr gumy: menší / větší',

      // Action shortcuts
      save: 'Uložit',
      undo: 'Zpět',
      redo: 'Znovu',
      deleteSelected: 'Smazat vybraný polygon',
      finishShape: 'Dokončit rozpracovaný tvar',

      // View shortcuts
      zoom: 'Přiblížit/oddálit',
      resetView: 'Resetovat pohled',
      fitToScreen: 'Přizpůsobit obrazovce',

      // Navigation shortcuts
      cycleModes: 'Procházet režimy',
      cycleModesReverse: 'Procházet režimy (zpět)',
      cancel: 'Zrušit aktuální operaci',
      showHelp: 'Zobrazit tuto nápovědu',

      // Conditions
      requiresSelection: 'Vyžaduje výběr polygonu',

      // Legacy keys (kept for backward compatibility)
      v: 'Režim zobrazení',
      e: 'Režim úpravy vrcholů',
      a: 'Režim přidávání bodů',
      n: 'Vytvořit nový polygon',
      s: 'Režim řezání',
      d: 'Režim mazání',
      shift: 'Držet pro automatické přidávání bodů',
      ctrlZ: 'Zpět',
      ctrlY: 'Znovu',
      delete: 'Smazat vybraný polygon',
      esc: 'Zrušit aktuální operaci',
      plus: 'Přiblížit',
      minus: 'Oddálit',
      r: 'Resetovat pohled',
    },
    tips: {
      header: 'Tipy:',
      edit: {
        createPoint: 'Klikněte pro vytvoření nového bodu',
        holdShift: 'Držte Shift pro automatické vytváření sekvence bodů',
        closePolygon: 'Uzavřete polygon kliknutím na první bod',
      },
      slice: {
        startSlice: 'Klikněte pro zahájení řezání',
        endSlice: 'Klikněte znovu pro dokončení řezání',
        cancelSlice: 'Esc zruší řezání',
      },
      addPoints: {
        hoverLine: 'Namiřte kurzor na čáru polygonu',
        clickAdd: 'Klikněte pro přidání bodu do vybraného polygonu',
        escCancel: 'Esc ukončí režim přidávání',
      },
    },
    helpTips: {
      editMode: [
        'Klikněte pro vytvoření nového bodu',
        'Držte Shift pro automatické vytváření sekvence bodů',
        'Uzavřete polygon kliknutím na první bod',
      ],
      slicingMode: [
        'Klikněte pro zahájení řezání',
        'Klikněte znovu pro dokončení řezání',
        'Esc zruší řezání',
      ],
      pointAddingMode: [
        'Namiřte kurzor na čáru polygonu',
        'Klikněte pro přidání bodu do vybraného polygonu',
        'Esc ukončí režim přidávání',
      ],
    },
    loading: 'Načítání segmentace...',
    noPolygons: 'Nebyly nalezeny žádné polygony',
    polygonNotFound: 'Polygon nebyl nalezen',
    invalidSlice: 'Neplatná operace řezání',
    sliceSuccess: 'Polygon byl úspěšně rozřezán',
    sliceFailed: 'Řezání polygonu selhalo',
    instructions: {
      slice: {
        selectPolygon: '1. Klikněte na polygon pro jeho výběr k řezání',
        placeFirstPoint: '2. Klikněte pro umístění prvního bodu řezání',
        placeSecondPoint:
          '3. Klikněte pro umístění druhého bodu řezání a provedení řezu',
        cancel: 'Stiskněte ESC pro zrušení',
      },
      create: {
        startPolygon: '1. Klikněte pro zahájení vytváření polygonu',
        continuePoints:
          '2. Pokračujte klikáním pro přidání dalších bodů (potřeba minimálně 3)',
        finishPolygon:
          '3. Pokračujte v přidávání bodů nebo klikněte blízko prvního bodu pro uzavření polygonu',
        holdShift: 'Držte SHIFT pro automatické přidávání bodů',
        cancel: 'Stiskněte ESC pro zrušení',
      },
      createPolyline: {
        start: 'Kliknutím umístíte první bod mikrotubulu',
        finish: 'Tvorbu ukončíte stiskem Enter nebo dvojklikem',
        holdShift: 'Podržte SHIFT pro automatické přidávání bodů',
        cancel: 'Stiskněte ESC pro zrušení',
      },
      addPoints: {
        clickVertex: 'Klikněte na jakýkoli vrchol pro zahájení přidávání bodů',
        clickVertexMt: 'Klikněte na konec mikrotubulu pro jeho prodloužení',
        addPointsMt:
          'Klikáním přidávejte body, poté ukončete stiskem Enter nebo dvojklikem',
        addPoints:
          'Klikněte pro přidání bodů, poté klikněte na jiný vrchol pro dokončení. Klikněte přímo na jiný vrchol bez přidávání bodů pro odstranění všech bodů mezi nimi.',
        holdShift: 'Držte SHIFT pro automatické přidávání bodů',
        cancel: 'Stiskněte ESC pro zrušení',
        joinHint:
          'Kliknutím na koncový bod jiné polylinie je spojíte — štítky se musí shodovat, pokud jedna strana není bez štítku',
      },
      editVertices: {
        selectPolygon: 'Klikněte na polygon pro jeho výběr k úpravě',
        dragVertices: 'Klikněte a táhněte vrcholy pro jejich přesunutí',
        addPoints: 'Držte SHIFT a klikněte na vrchol pro přidání bodů',
        deleteVertex: 'Dvojklik na vrchol pro jeho smazání',
      },
      moveShape: {
        dragShape: 'Klikněte na tvar a táhnutím jej přesuňte',
        rigid: 'Přesune se celý tvar — vrcholy si zachovají vzájemné rozestupy',
      },
      erasePolyline: {
        dragToErase:
          'Táhněte přes mikrotubuly — část pod gumou se odstraní; přejetím prostředku se mikrotubul rozdělí na dva',
        radius: 'Poloměr: posuvník v horní liště nebo klávesy [ a ]',
        escCancels: 'Esc zruší tah',
      },
      deletePolygon: {
        scribbleToDelete:
          'Klikněte nebo táhněte přes tvary — vše, čeho se tah dotkne, se po puštění tlačítka smaže',
        escCancelsScribble: 'Esc tah zruší',
      },
      view: {
        selectPolygon: 'Klikněte na polygon pro jeho výběr',
        navigation: 'Táhněte pro posouvání • Rolujte pro zvětšování',
      },
      assignNeurite: {
        pickNeurite: 'Klikni na neurit a vyber ho',
        clickSomas: 'Pak klikni na každou somu, ke které patří',
        clickAgainRemoves: 'Opětovný klik na přiřazenou somu ji odebere',
      },
      modes: {
        assignNeurite: 'Přiřazování neuritů',
        slice: 'Režim řezání',
        create: 'Režim vytváření polygonu',
        createPolyline: 'Režim tvorby mikrotubulu',
        addPoints: 'Režim přidávání bodů',
        editVertices: 'Režim úpravy vrcholů',
        moveShape: 'Režim přesouvání',
        deletePolygon: 'Režim mazání polygonu',
        erasePolyline: 'Režim gumy',
        view: 'Režim zobrazení',
      },
      shiftIndicator: '⚡ SHIFT: Automatické přidávání bodů',
    },
  },
  auth: {
    signIn: 'Přihlásit se',
    signUp: 'Registrovat se',
    redirectingToDashboard: 'Přesměrování na nástěnku...',
    signOut: 'Odhlásit se',
    forgotPassword: 'Zapomněli jste heslo?',
    resetPassword: 'Obnovit heslo',
    dontHaveAccount: 'Nemáte účet?',
    alreadyHaveAccount: 'Již máte účet?',
    signInWith: 'Přihlásit se pomocí',
    signUpWith: 'Registrovat se pomocí',
    orContinueWith: 'nebo pokračujte s',
    rememberMe: 'Zapamatovat si mě',
    emailRequired: 'E-mail je povinný',
    passwordRequired: 'Heslo je povinné',
    invalidEmail: 'Neplatná e-mailová adresa',
    passwordTooShort: 'Heslo musí mít alespoň 6 znaků',
    passwordsDontMatch: 'Hesla se neshodují',
    successfulSignIn: 'Úspěšné přihlášení',
    successfulSignUp: 'Úspěšná registrace',
    verifyEmail: 'Zkontrolujte prosím svůj e-mail pro potvrzení účtu',
    successfulSignOut: 'Úspěšné odhlášení',
    signOutFailed: 'Odhlášení se nezdařilo. Zkuste to prosím znovu.',
    checkingAuthentication: 'Kontrola ověření...',
    loadingAccount: 'Načítání vašeho účtu...',
    processingRequest: 'Zpracování vašeho požadavku...',
    signInToAccount: 'Přihlaste se ke svému účtu',
    accessPlatform: 'Přístup k platformě pro segmentaci mikroskopických snímků',
    emailAddress: 'E-mailová adresa',
    emailPlaceholder: 'vas@email.com',
    password: 'Heslo',
    passwordPlaceholder: '••••••••',
    signingIn: 'Přihlašování...',
    redirectingToSignIn: 'Přesměrování k přihlášení...',
    fillAllFields: 'Vyplňte prosím všechna pole',
    signInSuccess: 'Úspěšně přihlášen',
    signInFailed: 'Přihlášení selhalo',
    registrationSuccess: 'Registrace úspěšná',
    registrationFailed: 'Registrace selhala',
    logoutFailed: 'Odhlášení selhalo',
    profileUpdateFailed: 'Aktualizace profilu selhala',
    tokenMissing: 'Chybí autentizační token',
    tokenExpired: 'Platnost tokenu vypršela',
    pleaseSignInAgain: 'Prosím přihlaste se znovu',
    welcomeMessage:
      'Vítejte na platformě pro segmentaci mikroskopických snímků',
    confirmationRequired:
      'Potvrzovací text je povinný a musí se shodovat s vaší e-mailovou adresou',
    agreeToTerms: 'Přihlášením souhlasíte s našimi',
    termsOfService: 'Podmínkami služby',
    and: 'a',
    privacyPolicy: 'Zásadami ochrany osobních údajů',
    createAccount: 'Vytvořte svůj účet',
    signUpPlatform:
      'Zaregistrujte se pro použití platformy pro segmentaci mikroskopických snímků',
    confirmPassword: 'Potvrdit heslo',
    passwordsMatch: 'Hesla se shodují',
    passwordsDoNotMatch: 'Hesla se neshodují',
    agreeToTermsCheckbox: 'Souhlasím s',
    mustAgreeToTerms: 'Musíte souhlasit s podmínkami a ujednáními',
    creatingAccount: 'Vytváření účtu...',
    alreadyLoggedIn: 'Již jste přihlášeni',
    alreadySignedUp: 'Již jste zaregistrováni a přihlášeni.',
    goToDashboard: 'Přejít na Dashboard',
    signUpFailed: 'Registrace selhala',
    enterEmailForReset: 'Zadejte svou e-mailovou adresu pro reset hesla',
    sending: 'Odesílání...',
    sendNewPassword: 'Odeslat nové heslo',
    emailSent: 'Email odeslán',
    checkEmailForNewPassword:
      'Pokud pro tuto adresu existuje účet, je odkaz pro reset hesla na cestě do vaší schránky. Doručení může trvat několik minut.',
    resetPasswordEmailSent:
      'Pokud pro tuto adresu existuje účet, byl na ni odeslán odkaz pro reset hesla',
    resetPasswordError: 'Nepodařilo se odeslat email s novým heslem',
    backToSignIn: 'Zpět na přihlášení',
    didntReceiveEmail: 'Nedostali jste email?',
    rememberPassword: 'Vzpomněli jste si na heslo?',
    tryAgain: 'Zkusit znovu',
    enterNewPassword: 'Zadejte nové heslo',
    newPassword: 'Nové heslo',
    confirmPasswordPlaceholder: 'Potvrzení hesla',
    passwordRequirements: 'Heslo musí mít alespoň 8 znaků',
    resettingPassword: 'Resetování hesla...',
    passwordResetSuccess: 'Heslo úspěšně resetováno',
    passwordResetSuccessMessage:
      'Vaše heslo bylo úspěšně resetováno. Nyní se můžete přihlásit novým heslem.',
    invalidResetToken: 'Neplatný odkaz pro reset',
    invalidResetTokenMessage:
      'Tento odkaz pro reset hesla je neplatný nebo vypršel. Požádejte prosím o nový reset hesla.',
    requestNewReset: 'Požádat o nový reset',
  },
  profile: {
    title: 'Profil',
    about: 'O mně',
    activity: 'Aktivita',
    projects: 'Projekty',
    papers: 'Články',
    analyses: 'Analýzy',
    recentProjects: 'Nedávné projekty',
    recentAnalyses: 'Nedávné analýzy',
    accountDetails: 'Detaily účtu',
    accountType: 'Typ účtu',
    joinDate: 'Datum registrace',
    lastActive: 'Naposledy aktivní',
    projectsCreated: 'Vytvořené projekty',
    imagesUploaded: 'Nahrané obrázky',
    segmentationsCompleted: 'Dokončené segmentace',
    editProfile: 'Upravit profil',
    joined: 'Připojen',
    copyApiKey: 'Kopírovat API klíč',
    collaborators: 'Spolupracovníci',
    noCollaborators: 'Žádní spolupracovníci',
    connectedAccounts: 'Propojené účty',
    connect: 'Propojit',
    recentActivity: 'Nedávná aktivita',
    noRecentActivity: 'Žádná nedávná aktivita',
    statistics: 'Statistiky',
    totalImagesProcessed: 'Celkem zpracovaných obrázků',
    recentPublications: 'Nedávné publikace',
    viewAll: 'Zobrazit vše',
    noPublications: 'Zatím žádné publikace',
    today: 'dnes',
    yesterday: 'včera',
    daysAgo: 'dní nazpět',
    completionRate: 'míra dokončení',
    createdProject: 'Vytvořil projekt',
    completedSegmentation: 'Dokončil segmentaci pro',
    uploadedImage: 'Nahrál obrázek',
    avatar: {
      uploadButton: 'Nahrát Avatar',
      selectFile: 'Vybrat obrázek avatara',
      cropTitle: 'Oříznutí Avatara',
      cropDescription: 'Ořízněte svůj avatar pro perfektní zobrazení',
      zoomLevel: 'Úroveň Přiblížení',
      cropInstructions:
        'Táhněte pro přesunutí, použijte posuvník pro přiblížení',
      applyChanges: 'Použít Změny',
      processing: 'Zpracovává se...',
      invalidFileType: 'Neplatný typ souboru. Vyberte prosím obrázek.',
      fileTooLarge: 'Soubor je příliš velký. Maximální velikost je 5MB.',
      cropError: 'Chyba při zpracování obrázku. Zkuste to znovu.',
      uploadSuccess: 'Avatar byl úspěšně nahrán',
      uploadError: 'Nepodařilo se nahrát avatar. Zkuste to znovu.',
    },
  },
  status: {
    segmented: 'Segmentováno',
    processing: 'Zpracovává se',
    queued: 'Ve frontě',
    failed: 'Chyba',
    no_segmentation: 'Bez segmentace',
    disconnected: 'Odpojeno od serveru',
    error: 'Chyba ML služby',
    ready: 'Připraven k segmentaci',
    online: 'Online',
    offline: 'Offline',
    noPolygons: 'Žádné polygony',
  },
  queue: {
    title: 'Segmentační fronta',
    connected: 'Připojeno',
    disconnected: 'Odpojeno',
    waiting: 'čeká',
    processing: 'zpracovává se',
    resegmentSelected: 'Znovu segmentovat vybrané ({{count}})',
    segmentSelected: 'Segmentovat vybrané',
    segmentSelectedWithCount: 'Segmentovat vybrané ({{count}})',
    selectNothingTooltip: 'Vyberte obrázky k segmentaci',
    segmentMixed:
      'Segmentovat {{new}} + Znovu {{resegment}} (celkem {{total}})',
    segmentTooltip:
      '{{new}} nových obrázků bude segmentováno, {{resegment}} vybraných obrázků bude znovu segmentováno',
    totalProgress: 'Celkový postup',
    images: 'obrázků',
    loadingStats: 'Načítání statistik...',
    connectingMessage:
      'Připojuji se k serveru... Real-time aktualizace budou brzy dostupné.',
    emptyMessage:
      'Ve frontě nejsou žádné obrázky. Nahrajte obrázky a přidejte je do fronty pro segmentaci.',
    addingToQueue: 'Přidáváno do fronty...',
    cancelSegmentation: 'Zrušit segmentaci',
    segmentationCancelled: '{{count}} segmentace zrušena',
    segmentationCancelled_other: '{{count}} segmentace zrušeny',
    cancelFailed: 'Nepodařilo se zrušit segmentaci',
    // Cancel All functionality
    cancelAll: 'Zrušit vše',
    cancelAllTooltip: 'Zrušit všech {{count}} segmentačních úkolů',
    confirmCancelAll: 'Zrušit všechny segmentace?',
    confirmCancelAllDescription:
      'Chystáte se zrušit {{count}} segmentačních úkolů ve všech vašich projektech.',
    processingTasks: '{{count}} úkolů se právě zpracovává',
    queuedTasks: '{{count}} úkolů ve frontě',
    cancelAllWarning:
      'Tuto akci nelze vrátit zpět. Zrušené úkoly bude nutné znovu odeslat.',
    confirmCancelAllButton: 'Ano, zrušit {{count}} úkolů',
    cancellingAllSegmentations: 'Ruším všechny segmentace...',
    allSegmentationsCancelled: 'Úspěšně zrušeno {{count}} segmentací',
    affectedProjects: 'Ovlivněno {{count}} projektů',
    cancelAllFailed: 'Nepodařilo se zrušit segmentace',
    cancelAllError: 'Chyba při rušení segmentací',
    cancelling: 'Ruším...',
    processingSlots: 'Zpracovávací sloty',
    parallel: 'paralelně',
    users: 'uživatelů',
    active: 'aktivní',
    you: 'Vy',
    yourSlot: 'Váš slot: #{{slot}}',
    concurrentUsers: 'Také zpracovává: {{users}}',
    availableSlots: '{{count}} slot dostupný',
    availableSlots_other: '{{count}} slotů dostupných',
    yourPosition: 'Vaše pozice',
    estimatedWait: 'Odh. čekání',
    allSlotsActive:
      'Všechny zpracovávací sloty jsou obsazeny – dosažena maximální kapacita paralelního zpracování',
    slotAvailable:
      'Slot je dostupný! Pozice #{{position}} (~{{waitTime}} min čekání)',
  },
  toast: {
    error: 'Došlo k chybě',
    success: 'Operace úspěšná',
    info: 'Informace',
    warning: 'Varování',
    loading: 'Načítání...',
    failedToUpdate: 'Nepodařilo se aktualizovat data. Zkuste to prosím znovu.',
    fillAllFields: 'Vyplňte prosím všechna pole',
    operationFailed: 'Operace selhala. Zkuste to prosím znovu.',
    unexpectedError: 'Neočekávaná chyba',
    somethingWentWrong: 'Něco se pokazilo. Zkuste to prosím později.',
    somethingWentWrongPage: 'Něco se pokazilo při načítání této stránky.',
    returnToHome: 'Návrat domů',
    operationCompleted: 'Operace byla úspěšně dokončena',
    dataSaved: 'Data byla úspěšně uložena',
    dataUpdated: 'Data byla úspěšně aktualizována',
    reconnecting: 'Znovu se připojuji k serveru...',
    reconnected: 'Připojení k serveru obnoveno',
    connectionFailed: 'Nepodařilo se obnovit připojení k serveru',
    segmentationRequested: 'Požadavek na segmentaci odeslán',
    segmentationCompleted: 'Segmentace obrázku dokončena',
    segmentationFailed: 'Segmentace selhala',
    segmentationResultFailed: 'Nepodařilo se získat výsledek segmentace',
    segmentationStatusFailed: 'Nepodařilo se zkontrolovat stav segmentace',
    exportCompleted: 'Export byl úspěšně dokončen!',
    exportFailed: 'Export selhal. Zkuste to prosím znovu.',
    project: {
      created: 'Projekt byl úspěšně vytvořen',
      createFailed: 'Nepodařilo se vytvořit projekt',
      deleted: 'Projekt byl úspěšně smazán',
      deleteFailed: 'Nepodařilo se smazat projekt',
      notFound: 'Projekt nebyl nalezen',
      urlCopied: 'URL projektu bylo zkopírováno do schránky',
      unshared: 'Projekt byl odebrán ze sdílených',
      invalidResponse: 'Odpověď serveru byla neplatná',
      readyForImages: 'je připraven pro obrázky',
      createdAtRootInstead: 'Projekt vytvořen na hlavní úrovni',
      moveToFolderFailed:
        'Nepodařilo se ho vložit do aktuální složky — přesuň ho tam ručně.',
      selected: '{{count}} obrázek vybrán',
      selected_other: '{{count}} obrázky vybrány',
      deleteSelected: 'Smazat vybrané',
    },
    profile: {
      loadFailed: 'Nepodařilo se načíst data profilu',
      consentUpdated: 'Předvolby souhlasu byly úspěšně aktualizovány',
    },
    segmentation: {
      deleted: 'Polygon byl smazán',
      deletedCount: 'Smazáno objektů: {{count}}',
      cannotDeleteVertex:
        'Nelze smazat vrchol - polygon potřebuje alespoň 3 body',
      vertexDeleted: 'Vrchol byl úspěšně smazán',
      joinClassMismatch: 'Tyto polylinie mají různé štítky a nelze je spojit',
      failed: 'Segmentace selhala',
      saved: 'Segmentace byla úspěšně uložena',
      started: 'Segmentace byla zahájena',
      completed: 'Segmentace byla úspěšně dokončena',
      completedWithCount: 'Segmentace dokončena! Nalezeno {{count}} objektů',
      batchStarted: 'Segmentace zahájena pro {{count}} obrázků',
      batchCompleted:
        '✅ {{count}} obrázků úspěšně segmentováno ({{duration}}s)',
      batchCompletedWithErrors:
        '⚠️ Dávka dokončena: {{successful}} úspěšných, {{failed}} neúspěšných ({{duration}}s)',
      noPolygons: 'Nebyly nalezeny žádné polygony segmentace',
      reloadFailed:
        'Nepodařilo se načíst výsledky segmentace. Obnovte prosím stránku.',
      autosaveFailed: 'Automatické ukládání selhalo - změny mohou být ztraceny',
    },
    // Multi-channel canvas actions
    multiChannel: {
      allChannelsFailed: 'Nepodařilo se načíst kanály obrázku',
      someChannelsFailed: 'Některé kanály obrázku se nepodařilo načíst',
    },
    upload: {
      failed: 'Nepodařilo se obnovit obrázky po nahrání',
      cancelUpload: 'Zrušit nahrávání',
      uploadCancelled: 'Nahrávání zrušeno',
      uploadCancelledSuccess: 'Nahrávání úspěšně zrušeno',
      redirectingToGallery: 'Přesměrování do galerie obrázků...',
    },
  },
  imageDeleted: 'Obrázek byl úspěšně smazán',
  deleteImageFailed: 'Smazání obrázku selhalo',
  deleteImageError: 'Chyba při mazání obrázku',
  imageAlreadyProcessing: 'Obrázek se již zpracovává',
  processImageFailed: 'Zpracování obrázku selhalo',
  exportDialog: {
    title: 'Možnosti exportu',
    includeMetadata: 'Zahrnout metadata',
    includeSegmentation: 'Zahrnout segmentaci',
    includeObjectMetrics: 'Zahrnout metriky objektů',
    exportMetricsOnly: 'Exportovat pouze metriky (XLSX)',
    selectImages: 'Vyberte obrázky k exportu',
    selectAll: 'Vybrat vše',
    selectNone: 'Odznačit vše',
    noImagesAvailable: 'Žádné obrázky nejsou k dispozici',
  },
  project: {
    // Segmentation-model picker, beside the project-type pill.
    changeSegmentationModel: 'Změnit segmentační model',
    modelChoiceForType: 'Modely dostupné pro tento typ projektu',
    modelOnlyOptionForType: 'Jediný model pro tento typ projektu',
    modelUpdated: 'Segmentační model byl změněn',
    modelUpdateFailed: 'Segmentační model se nepodařilo změnit',
    selected: '{{count}} obrázek vybrán',
    selected_other: '{{count}} obrázky vybrány',
    deleteSelected: 'Smazat vybrané',
    deleteAnnotations: 'Smazat anotace',
    addChannel: 'Přidat kanál',
    manageChannels: 'Spravovat kanály',
    removeChannel: 'Odebrat kanál',
    removeChannelDescription:
      'Odebere kanál z {{frames}} vybraných snímků. Obrázky jednotlivých snímků se smažou; u kanálu přidaného po nahrání jsou jedinou kopií.',
    removeChannelPick: 'Kanál k odebrání',
    removeChannelSegSourceWarning:
      'Toto je segmentační zdroj. Bez něj se video nikdy nesegmentuje a nikde jinde se to nedozvíte.',
    removeChannelTypeToConfirm: 'Pro potvrzení napište {{channel}}',
    removeChannelSuccess: 'Kanál {{channel}} odebrán z {{frames}} snímků',
    removeChannelNoop: 'Žádný z vybraných snímků kanál {{channel}} neměl',
    removeChannelSegSourceCleared:
      'Video už nemá segmentační zdroj — před další segmentací ho nastavte.',
    removeChannelFailed: 'Kanál se nepodařilo odebrat',
    addChannelSuccess: 'Kanál {{channels}} přidán k {{frames}} snímkům',
    addChannelAlignWarning:
      'Zarovnání selhalo u {{failed}} z {{frames}} snímků — zarovnáno bylo jen {{shifted}}. Kanály nelze zkorelovat (nemají společnou strukturu); snímky byly přidány neposunuté.',
    addChannelAlignWarningImplausible:
      'Zarovnání selhalo u {{failed}} z {{frames}} snímků — zarovnáno bylo jen {{shifted}}. Byl nalezen zřetelný posun, ale příliš velký na to, aby byl věrohodný, proto byl zahozen a snímky byly přidány neposunuté. Ověřte, že přidávaný kanál pochází ze stejného zorného pole a není oříznutý ani posunutý vůči cílovému videu.',
    addChannelAlignWarningShape:
      'Zarovnání selhalo u {{failed}} z {{frames}} snímků — zarovnáno bylo jen {{shifted}}. Přidávaný kanál má jiné rozměry v pixelech než cílové snímky, proto je nelze zarovnat; snímky byly přidány neposunuté.',
    addChannelFailed: 'Nepodařilo se přidat kanál',
    addChannelDialog: {
      title: 'Přidat kanál',
      description:
        'Přidejte k vybraným snímkům další kanál nahráním videa/stacku se stejným počtem snímků, nebo jednoho obrázku, který se otiskne na každý vybraný snímek.',
      selectionSummary: 'Vybráno {{frames}} snímků napříč {{videos}} videi.',
      sourceLabel: 'Zdrojový soubor (video / stack / obrázek)',
      dropPrompt: 'Přetáhněte soubor sem, nebo klikněte pro výběr',
      dropInvalidType: 'Nepodporovaný typ souboru.',
      dropTooManyFiles: 'Najednou lze přidat pouze jeden soubor.',
      removeFile: 'Odebrat soubor',
      imageHint: 'Jeden obrázek → otiskne se na každý vybraný snímek.',
      videoHint:
        'Video/stack → musí mít přesně {{frames}} snímků a patřit jednomu videu.',
      nameLabel: 'Název kanálu',
      namePlaceholder: 'např. GFP',
      alignLabel: 'Zarovnat k segmentačnímu kanálu',
      alignHint: 'Registrace fázovou korelací, která opraví malý drift stolku.',
      multiVideoError:
        'Video/stack lze přidat jen ke snímkům jednoho videa. Vyberte snímky z jednoho videa, nebo nahrajte jeden obrázek.',
      uploading: 'Nahrávání… {{percent}} %',
      adding: 'Přidávání…',
      confirm: 'Přidat kanál',
    },
    annotationsDeleted: 'Anotace smazány u {{count}} obrázků',
    annotationsDeleteFailed: 'Nepodařilo se smazat anotace u {{count}} obrázků',
    deleteAnnotationsDialog: {
      title: 'Smazat anotace?',
      description:
        'Smaže segmentační anotace u {{count}} vybraných obrázků. Obrázky zůstanou, ale jejich výsledky segmentace se odstraní. Tuto akci nelze vrátit.',
    },
    imagesDeleted: '{{count}} obrázek smazán',
    imagesDeleted_other: '{{count}} obrázky smazány',
  },
  export: {
    lostJob: 'Server o tomto exportu už neví, nejspíš ho přerušil restart.',
    lostJobRestarted:
      'Server se restartoval, zatímco export čekal na sledování videí; export byl spuštěn znovu se stejným nastavením.',
    startAgain: 'Spustit znovu',
    // Neurite-only metric controls.
    neuriteMetrics: {
      title: 'Metriky neuritů',
      description:
        'Přiřadí každý neurit k somě a vyexportuje tabulky po buňkách včetně vývojového stadia a k nim tabulku Intensity s intenzitou somat a neuritů na každém kanálu.',
      classify: 'Odfiltrovat neneuronální somy',
      classifyHint:
        'Doučený klasifikátor odmítne růstové kužely a fragmenty buněk. Odmítnuté objekty zůstanou v tabulce se soma_neuronal = 0.',
      classifyOffWarning:
        'Bez filtru vypadá neurit končící ve vlastním růstovém kuželu jako spojení dvou buněk. Spojení budou nadhodnocená a polovina délky se připíše špatnému objektu.',
    },
    mtKymographs: {
      title: 'Analýza rychlosti z kymografu',
      description:
        'Detekce pohyblivých částic na kymografu pro každý mikrotubul a export jejich rychlostí.',
      enable: 'Zahrnout analýzu kymografů',
      velocityMetrics: 'Metriky rychlosti (CSV)',
      segmentedImages: 'Segmentované kymografy (PNG)',
      modeKymograph: 'Kymograf (prostor × čas)',
      modeProfiles: 'Profily intenzity (na obrázek)',
      singleFrameHint:
        'Jen jeden snímek — kymograf potřebuje časovou řadu, proto se exportuje pouze profil intenzity.',
      profilesHint:
        'Exportuje jeden matplotlib graf intenzity v závislosti na pozici pro každý snímek a k tomu CSV s intenzitami.',
      lineWidthLabel: 'Šířka linie (px)',
      lineWidthHelp:
        'Šířka linie vzorkované podél každého mikrotubulu, měřená napříč ním. Hodnota 1 odebere jediný pixel. Platí stejně pro kymografy i profily intenzity.',
      lineReduceLabel: 'Napříč šířkou',
      lineReduceHelp:
        'Jak se pixely napříč šířkou sloučí do jedné hodnoty. Průměr odpovídá ImageJ, maximum je jasnější, ale zkreslují ho ojedinělé horké pixely.',
      lineReduceMean: 'Průměr',
      lineReduceMax: 'Maximum',
      minIntensityLabel: 'Min. intenzita trajektorie',
      minIntensityHelp:
        'Zahodit trajektorie slabší než tolik syrových jednotek intenzity nad vlastním pozadím. Absolutní, takže nezávisí na škálování obrazu — ale není přenosné mezi kanály. Prázdné ponechá vše. Platí jen pro automaticky detekované trajektorie: uložené úpravy kymografů se exportují tak, jak byly uloženy.',
      trackedSelectionNotice:
        'U sledovaných videí výběr určuje jen to, která videa se exportují; jejich kymografy vždy použijí všechny snímky. Částečně vybráno: {{videos}}.',
    },
    mt: {
      sectionTitle: 'Metriky mikrotubulů',
      sectionDescription:
        'Délka, plocha a intenzita signálu pro každý MT z původního ND2/TIFF souboru. Odečteno median pozadí (mimo dilatovanou masku MT).',
      intensityNote:
        'Intenzita signálu podle kanálu — včetně součtové (integrované) intenzity — se vždy vypočítá pro každý kanál a zapíše do tabulky metrik. Není třeba nic vybírat.',
      wideNote:
        'Každý kanál má vlastní řádek v metrics.csv (viz sloupec „channel“). Doprovodný soubor metrics_wide.csv — a další list v metrics.xlsx — dá všechny kanály téhož mikrotubulu na jeden řádek, pro každý kanál jednu sadu sloupců.',
      thicknessLabel: 'Tloušťka MT (px)',
      thicknessHelp:
        'Šířka pásu podél polyline, ze kterého se sbírá signál. 5 px odpovídá běžnému průměru mikrotubulu při 100× widefield.',
      marginLabel: 'Okraj pozadí (× tloušťka)',
      marginHelp:
        'Pixely v tomto poloměru (tloušťka × násobek) od libovolného MT se z pozadí vyloučí. Vyšší = konzervativnější.',
    },
    advancedExport: 'Pokročilý export',
    advancedOptions: 'Pokročilé možnosti exportu',
    configureSettings:
      'Nakonfigurujte nastavení exportu pro vytvoření komplexního balíčku dat',
    general: 'Obecné',
    visualization: 'Vizualizace',
    formatsTab: 'Formáty',
    exportContents: 'Obsah exportu',
    selectContent: 'Vyberte typy obsahu k zahrnutí do exportu',
    includeOriginal: 'Zahrnout původní obrázky',
    includeVisualizations: 'Zahrnout vizualizace s očíslovanými polygony',
    includeDocumentation: 'Zahrnout dokumentaci a metadata',
    selectedImages: 'Vybrané obrázky',
    imagesSelected: '{{count}} z {{total}} obrázků vybráno',
    selectAll: 'Vybrat vše',
    allSelected: 'Všech {{count}} obrázků vybráno',
    selectAllProject: 'Vybrat všech {{count}} obrázků',
    selectNone: 'Nevybrat žádný',
    imageSelection: 'Výběr obrázků',
    chooseImages: 'Vyberte obrázky k zahrnutí do exportu',
    searchImages: 'Hledat obrázky...',
    sortBy: 'Seřadit podle',
    sortOptions: {
      date: 'Datum',
      name: 'Název',
      status: 'Stav',
    },
    showingImages: 'Zobrazeno {{start}}-{{end}} z {{total}}',
    noImagesFound: 'Žádné obrázky nenalezeny',
    qualitySettings: 'Nastavení kvality',
    imageQuality: 'Kvalita obrázku',
    compressionLevel: 'Úroveň komprese',
    outputResolution: 'Výstupní rozlišení',
    colorSettings: 'Nastavení barev',
    backgroundColor: 'Barva pozadí',
    strokeColor: 'Barva obrysu',
    strokeWidth: 'Šířka obrysu',
    fontSize: 'Velikost písma',
    showNumbers: 'Zobrazit čísla polygonů',
    showLabels: 'Zobrazit popisky',
    scaleConversion: 'Převod měřítka',
    pixelToMicrometerScale: 'Kalibrace pixel na mikrometry',
    scaleDescription:
      'Určete, kolik mikrometrů představuje jeden pixel pro převod měření',
    scaleMicrotubuleHint:
      'U videí mikrotubulů se pro každé video použije velikost pixelu uložená v jeho souboru a tato hodnota jen doplní videa, která ji nemají. Hodnota, kterou sem zadáte ručně, ji v tabulkách metrik nahradí u všech videí; kymografy si ponechají vlastní velikost pixelu každého videa.',
    scalePlaceholder: 'např. 0,5 (1 pixel = 0,5 µm)',
    scaleUnit: 'µm/pixel',
    scaleWarning:
      'Poznámka: Hodnota měřítka nad 1 µm/pixel indikuje velmi nízkou magnifikaci. Prosím ověřte.',
    outputSettings: 'Nastavení výstupu',
    exportFormats: {
      yolo: 'YOLO Formát',
      excel: 'Excel Formát',
      json: 'JSON Formát',
    },
    // Progress panel specific
    title: 'Průběh exportu',
    readyToDownload: 'Export připraven ke stažení',
    fallbackMode: 'Režim dotazování',
    fallbackMessage:
      'Používáme dotazování pro aktualizace průběhu kvůli problémům s připojením',
    exportFormatsLabel: 'Formáty exportu',
    exportToZip: 'Exportovat do ZIP archívu',
    generateExcel: 'Generovat Excel metriky',
    includeCocoFormat: 'Zahrnout anotace ve formátu COCO',
    includeJsonMetadata: 'Zahrnout JSON metadata',
    microtubuleAnnotationsNote:
      'Mikrotubulární projekty exportují anotace jako ImageJ RoiSet + CVAT 1.1 (vždy zahrnuto), každá nese třídu tubulin typu. COCO/YOLO/JSON se pro mikrotubuly nepoužívají.',
    preparing: 'Příprava exportu...',
    processing: 'Zpracování {{current}} z {{total}}',
    processingExport: 'Zpracování...',
    packaging: 'Vytváření balíčku...',
    completed: 'Export dokončen',
    downloading: 'Stahování...',
    cancelling: 'Ruší se...',
    cancelled: 'Export zrušen',
    cancelExport: 'Zrušit export',
    connected: 'Připojeno',
    disconnected: 'Odpojeno',
    reconnecting: 'Připojování...',
    startExport: 'Spustit export',
    cancel: 'Zrušit',
    download: 'Stáhnout',
    retry: 'Opakovat',
    close: 'Zavřít',
    exportError: 'Export selhal',
    exportFailed: 'Export selhal',
    exportComplete: 'Export dokončen',
    metricsExportComplete: 'Export metrik dokončen',
    connectionError: 'Spojení ztraceno během exportu',
    serverError: 'Nastala chyba serveru',
    invalidSelection: 'Vyberte prosím alespoň jeden obrázek',
    noData: 'Žádná data k exportu nejsou k dispozici',
    segmentationData: 'Data segmentace',
    spermMetrics: 'Metriky spermií',
    cocoFormat: 'Formát COCO',
    cocoFormatTitle: 'Export formátu COCO',
    downloadJson: 'Stáhnout JSON',
  },
  docs: {
    // Hlavička
    badge: 'Dokumentace',
    title: 'Dokumentace SpheroSeg',
    subtitle:
      'Vše, co platforma umí, pro všech sedm typů projektů — s vyhledáváním',
    backTo: 'Zpět na {{page}}',

    // Vyhledávání
    search: {
      placeholder: 'Hledat v dokumentaci…',
      hint: 'Stisknutím / začnete hledat. Odpovídající sekce se vyfiltrují a zvýrazní.',
      results: 'Odpovídajících sekcí: {{count}}',
      noResults: 'Hledání nic nenašlo',
      noResultsHint:
        'Zkuste kratší dotaz nebo pojem jako „kanál“, „kymograf“, „export“ či „práh“.',
      clear: 'Zrušit hledání',
    },

    // Navigace
    navigation: 'Navigace',
    nav: {
      introduction: 'Úvod',
      gettingStarted: 'Začínáme',
      projectTypes: 'Typy projektů',
      uploadingImages: 'Nahrávání dat',
      videosChannels: 'Videa a kanály',
      modelSelection: 'Modely',
      segmentationProcess: 'Segmentace',
      segmentationEditor: 'Editor',
      kymographs: 'Editor kymografu',
      exportFeatures: 'Export',
      automatedEssays: 'Automatizované eseje',
      segmenter: 'Segmenter',
      sharedProjects: 'Sdílení',
      publicApi: 'Veřejné API',
      troubleshooting: 'Řešení potíží',
    },

    // Úvod
    introduction: {
      title: 'Úvod',
      whatIs: 'Co je SpheroSeg?',
      description:
        'SpheroSeg je platforma pro segmentaci a měření mikroskopických snímků a časosběrných videí s pomocí umělé inteligence. Nabízí sedm typů projektů opřených o třináct segmentačních modelů, editor polygonů a polyline, sledování mikrotubulů napříč snímky a dávkový export.',
      developedBy:
        'Platformu vyvinul Ing. Michal Průšek, doktorand Fakulty jaderné a fyzikálně inženýrské ČVUT v Praze a výzkumný pracovník Ústavu teorie informace a automatizace AV ČR (ÚTIA), pod vedením Ing. Adama Novozámského, Ph.D., a prof. Ing. Filipa Šroubka, Ph.D., DSc., ve spolupráci s výzkumníky z Ústavu biochemie a mikrobiologie VŠCHT Praha.',
      addresses:
        'Začalo to obtížnou úlohou vymezit hranice sferoidů v mikroskopii. Dnes platforma pokrývá i rozpadající se sferoidy, testy hojení ran, morfologii spermií, časosběrná videa mikrotubulů, mikrokapsle a kultivované neurony — každý typ s vlastním modelem, měřeními i formátem exportu.',
    },

    // Začínáme
    gettingStarted: {
      title: 'Začínáme',
      accountCreation: 'Vytvoření účtu',
      accountDescription:
        'Registrace je otevřená, nic se neschvaluje. Účet drží pohromadě vaše projekty, snímky i výsledky.',
      accountSteps: {
        step1: 'Přejděte na stránku registrace',
        step2: 'Zadejte e-mailovou adresu a zvolte heslo',
        step3: 'Doplňte profil se svým jménem a institucí',
        step4:
          'Jazyk přepnete ikonou jazyka vedle profilu v záhlaví (a také v Nastavení, spolu s motivem) — segmentační model se nastavuje u každého projektu zvlášť',
      },
      firstProject: 'První projekt',
      projectDescription:
        'Projekt drží snímky a segmentace z nich vytvořené. Jeho typ určuje, jaké modely můžete spustit, co ukáže editor a jak se výsledky exportují — vybírejte tedy uvážlivě. Projekt pak snadno najdete, když jeho název napíšete do vyhledávání nad galerií: hledá ve všech složkách najednou a nezáleží na velikosti písmen ani na diakritice.',
      projectSteps: {
        step1: 'Na nástěnce klikněte na „Nový projekt“',
        step2: 'Zadejte název a volitelně popis',
        step3:
          'Zvolte typ projektu odpovídající vašemu vzorku — volba je povinná a nic není předvybrané (viz Typy projektů níže)',
        step4: 'Klikněte na „Vytvořit projekt“ a nahrajte data',
      },
    },

    // Typy projektů
    projectTypes: {
      title: 'Typy projektů',
      description:
        'Každý projekt má typ, který volíte při jeho založení. Není to jen štítek: určuje dostupné modely, tvar výstupní geometrie, panely v editoru i soubory, které dostanete při exportu.',
      types: {
        spheroid: {
          name: 'Sferoidy (standardní)',
          bestFor:
            'Pro: buněčné sferoidy ve světlém poli nebo fázovém kontrastu. Jediný typ s výběrem modelu — hned z pěti.',
          output: 'Výstup: uzavřené polygony s volitelnými otvory.',
        },
        spheroidInvasive: {
          name: 'Rozpadající se sferoidy',
          bestFor:
            'Pro: sferoidy rozptylující se do matrice. Klíčovým číslem je podíl mimo jádro (Index B); index rozpadu ukotvený v jádře se exportuje vedle něj.',
          output:
            'Výstup: uzavřené polygony; husté jádro je predikováno jako vlastní třída a vykresleno zeleně.',
        },
        wound: {
          name: 'Hojení ran',
          bestFor:
            'Pro: časosběrné snímky scratch testu. Přidává křivku uzavírání rány přes celou sérii.',
          output:
            'Výstup: uzavřené polygony pokrývající otevřenou ránu a list s plochou rány v čase včetně grafu.',
        },
        sperm: {
          name: 'Spermie',
          bestFor:
            'Pro: morfologii spermií, měřenou po částech buňky — s výchozím modelem hlavička, krček a bičík, s dvoudílným modelem jen hlavička a bičík.',
          output:
            'Výstup: otevřené polyline s třídou části a identifikátorem instance, barevně odlišené zeleně, oranžově a azurově.',
        },
        microtubules: {
          name: 'Mikrotubuly',
          bestFor:
            'Pro: časosběrné IRM snímky mikrotubulů, se sledováním napříč snímky, intenzitou po kanálech a kymografy.',
          output:
            'Výstup: otevřené polyline se stabilním ID stopy; exportuje se do ImageJ ROI a CVAT místo COCO či YOLO.',
        },
        microcapsule: {
          name: 'Mikrokapsle',
          bestFor:
            'Pro: kulaté mikrokapsle ve světlém poli, včetně kapslí, které se dotýkají.',
          output:
            'Výstup: jeden uzavřený polygon na kapsli. Kapsle useknuté okrajem snímku se do metrik nezapočítávají.',
        },
        neurite: {
          name: 'Neurity a somata',
          bestFor:
            'Pro: kultivované neurony ve fluorescenční mikroskopii. Modely jsou dva: výchozí čte jen tubulinový kanál; klasický segmentuje sloučení kanálů, které zaškrtnete, a je určen pro snímky, na nichž je buňka vidět až po spojení několika kanálů. Otázkou je, kolik z buňky je tělo a kolik výběžky.',
          output:
            'Výstup: uzavřené polygony ve dvou třídách — soma (tělo buňky) a neurit (výběžky) — kreslené purpurově a azurově. Export změří každou buňku a také intenzitu somat a neuritů na každém kanálu.',
        },
      },
      note: 'Typ zvolte ještě před nahráním dat.',
      noteText:
        'Kompatibilita modelů se řídí typem projektu, takže pozdější změna znamená, že stávající výsledky už nelze přepočítat modelem, který je vytvořil.',
    },

    // Nahrávání dat
    uploadImages: {
      title: 'Nahrávání dat',
      description:
        'Platforma přijímá jak samostatné snímky, tak časosběrná data. Video, ND2 nebo vícestránkový TIFF se stane kontejnerem s jedním záznamem na snímek.',
      formats: 'Podporované formáty a limity',
      formatsTable: {
        kind: 'Druh',
        extensions: 'Formáty',
        limit: 'Maximální velikost',
        imagesLabel: 'Samostatné snímky',
        imagesLimit: '20 MB na soubor',
        videosLabel: 'Videa a stacky',
        videosLimit: '100 GB na soubor',
      },
      methods: 'Jak nahrávat',
      methodsDescription: 'Tři rovnocenné způsoby:',
      methodsList: {
        dragDrop: 'Přetáhněte soubory na plochu pro nahrávání',
        browse: 'Klikněte na plochu a soubory vyberte v dialogu',
        batch:
          'Přetáhněte celou složku — projde se rekurzivně, až 10 000 souborů v jedné dávce',
        autoSegment:
          'Zaškrtněte „Segmentovat po nahrání“ a vše se rovnou zařadí do fronty',
      },
      tiffNote: 'TIFF může být obojí.',
      tiffNoteText:
        'TIFF se zpracuje jako stack, když je větší než 20 MB nebo skutečně obsahuje víc stránek — hlavička souboru se kontroluje, takže i malý vícekanálový TIFF se zpracuje správně. Jedinou výjimkou je jednostránkový barevný (RGB) TIFF: to je fotografie a zůstává obyčejným snímkem při jakékoli velikosti až do 512 MB.',
      note: 'Pro nejlepší výsledky:',
      noteText:
        'dbejte na dobrý kontrast mezi objektem a pozadím a na to, aby soubor nesl kalibraci pixelu, chcete-li měření v mikrometrech. Nahrání videa je jeden dlouhý požadavek — přenos i extrakce snímků probíhají společně, takže velký ND2 chvíli trvá.',
    },

    // Videa a kanály
    videosChannels: {
      title: 'Videa, snímky a kanály',
      description:
        'Časosběrná a vícekanálová data mají vlastní zpracování: kontejner pro záznam, jeden záznam na snímek a seznam kanálů, který ovládáte z editoru.',
      containers: 'Kontejnery a snímky',
      containerFacts: {
        frames:
          'Z jednoho nahrání vznikne kontejner a jeden záznam na snímek; snímky se v rozhraní číslují od 1. Editor kymografu čísluje snímky také od 1, stejně jako počítadlo snímků ve Video editoru, zatímco sloupce start_frame a end_frame v exportu kymografů jsou indexy snímků počítané od 0; smazání snímku posune čísla pozdějších snímků v editoru, tyto indexy však ne.',
        hidden:
          'Samotný kontejner se v galerii nezobrazuje a nikdy se nesegmentuje — segmentují se jen snímky.',
        positions:
          'ND2 nasnímaný na několika pozicích stolku se rozpadne na jeden záznam projektu pro každou pozici.',
        calibration:
          'Velikost pixelu a interval mezi snímky se načtou ze souboru, pokud tam jsou, a použijí se k automatickému převodu měření.',
      },
      channels: 'Kanály',
      channelsDescription:
        'Každý kanál je uložen jako vlastní obraz pro každý snímek. Právě jeden kanál může být zdrojem segmentace — ten, který model čte.',
      channelControls: {
        visibility: 'Zaškrtávátko přidá kanál do složeného zobrazení',
        color: 'Barevný čtvereček nastaví jeho odstín v překryvu',
        rename: 'Dvojklikem na název jej přejmenujete',
        opacity: 'Posuvník nastaví krytí od 0 do 100 %',
        source: 'Zdroj segmentace je označen „● src“',
      },
      sourceNote: 'Zkontrolujte zdroj segmentace.',
      sourceNoteText:
        'Pokud není žádný název kanálu rozpoznatelný, není označen žádný zdroj a použije se první kanál. U mikrotubulů to má následky: model pracuje jen s IRM, takže na fluorescenčním kanálu vytvoří přesvědčivé polyline, pod nimiž ale nic není.',
      windowLevel: 'Zobrazení 16bitových dat',
      windowLevelDescription:
        'Snímky s vysokou bitovou hloubkou se pro zobrazení mapují posuvníky Min a Max, doplněnými o Jas a Kontrast. Nad nimi je histogram aktivního kanálu na stejné ose jako posuvníky, s vyznačeným oknem, a tlačítko Auto nastaví Min a Max podle aktuálního snímku stejně jako Auto v ImageJ; každý další stisk saturuje víc. Okno je zvlášť pro každý kanál, nikoli sdílené: kanál se při prvním zobrazení automaticky přizpůsobí vlastním datům, poté si drží vaše meze a rozsah jen rozšiřuje, když přijdou jasnější snímky. Min, Max, Jas a Kontrast si aplikace pamatuje pro každý obrázek (video se počítá jako jeden obrázek) a pro váš účet, bez ukládání: obrázek se otevře tak, jak jste ho naposledy nechali, i po obnovení stránky nebo na jiném počítači. Kanály, na které jste nesáhli, se dál přizpůsobují automaticky, a Resetovat vrátí obrázek k automatickému přizpůsobení. Barvy a krytí kanálů se pamatují také. Přepínač Vyhlazovat obraz nahoře v kartě Zobrazení při přiblížení prolíná sousední pixely; po vypnutí je každý pixel snímku ostrý čtverec. Tento přepínač si prohlížeč pamatuje a Resetovat ho nemění.',
      navigation: 'Pohyb po snímcích',
      keys: {
        step: 'Předchozí / další snímek',
        play: 'Přehrát nebo pozastavit — pevných 10 snímků za sekundu, konec u posledního snímku',
      },
      mtExtras: 'Navíc pro projekty s mikrotubuly',
      mtExtrasList: {
        registration:
          'Registrace kanálů při nahrávání: zarovná každý kanál k prvnímu posunem o celé pixely, takže se nic neinterpoluje.',
        addChannel:
          'Přidat kanál: dodatečně připojí další kanál k vybraným snímkům, buď jeden obrázek otisknutý na všechny, nebo video párované snímek po snímku.',
        tracking:
          'Sledování napříč snímky proběhne automaticky, jakmile jsou hotové všechny snímky, a dá každému vláknu stabilní identitu i barvu. Předtím se každý snímek segmentovaný ze stránky projektu dekóduje ještě jednou s křivkami obou sousedních snímků, aby se vlákno dělilo ze snímku na snímek stejně; snímek, který jste upravili nebo znovu segmentovali v editoru, zůstane, jak je.',
        kymographs:
          'Jakmile má video sledované mikrotubuly, stránka projektu nabídne zobrazení Kymografy a video editor tlačítko Kymografy, které otevře editor kymografu.',
        flatField:
          'Nerovnoměrné osvětlení (flat field), dotaz při nahrání: když do projektu mikrotubulů vložíte .nd2 nebo .tif, aplikace se zeptá, jestli ho má opravit. K odpovědi ano je potřeba ke každému fluorescenčnímu kanálu snímek fluorescenčního roztoku zaostřený na sklo a pořízený se stejným objektivem, laserem, úhlem TIRF a zvětšením, na stejné části čipu kamery (nebo na větší, pokud jsou oba soubory .nd2: jeden snímek celého čipu pak poslouží pro každý výřez). Opraví se pak přímo snímky, jednou a natrvalo, takže vlákno v rohu se vzhledem i naměřeným jasem výrazně přiblíží stejnému vláknu uprostřed (bez opravy jsou rohy až asi o 40 % tmavší), a s opravenými snímky pracuje editor, segmentace, kymografy i exporty. Původní data zůstávají uložená tak, jak byla nasnímaná. Snímek roztoku je nutný, protože surový snímek TIRF vypadá rovnoměrně osvětlený: asi 90 % hodnoty každého pixelu tvoří offset kamery a nerovnoměrnost je jen v několika jednotkách nad ním. Bez referenčního snímku se nic neopravuje; IRM, přidané kanály, statické snímky a videa nahraná jako .mp4 nebo .avi (kódované snímky, ne hodnoty z kamery) se neopravují nikdy. Reference jiné laserové linky, reference příliš tmavá na spolehlivý profil, reference z jiné kamery, s jiným zvětšením nebo z jiné části čipu, reference s bublinou nebo okrajem komůrky a přesvícená reference se nepoužijí a karta nahrávání řekne proč.',
      },
    },

    // Modely
    modelSelection: {
      title: 'Modely',
      description:
        'Třináct modelů, každý svázaný s typy projektů, pro které je určen. Výběr nabízí jen kompatibilní modely: standardní sferoidové projekty volí z pěti, projekty se spermiemi a projekty s neurity a somaty ze dvou a ostatní typy mají právě jeden.',
      spheroidModels: 'Sferoidové modely — vyberte si',
      specialisedModels: 'Specializované modely — vázané na jeden typ projektu',
      models: {
        hrnet: {
          name: 'HRNet (vyvážený)',
          inferenceTime: 'Přibližně 0,20 s na snímek',
          bestFor:
            'Nejlepší pro: vyvážený výchozí bod, když záleží na hranicích i na rychlosti.',
          description:
            'Udržuje větev s vysokým rozlišením napříč celou sítí místo kódování a dekódování, což zachovává detail hranic.',
        },
        cbam: {
          name: 'CBAM-ResUNet (přesný)',
          inferenceTime: 'Přibližně 0,38 s na snímek',
          bestFor:
            'Nejlepší pro: obrázky do publikace a obtížné hranice, za zhruba dvojnásobek času HRNetu.',
          description:
            'Reziduální U-Net s kanálovou i prostorovou pozorností v každé úrovni — z pětice nejpřesnější hranice.',
        },
        unet: {
          name: 'UNet (nejrychlejší)',
          inferenceTime: 'Přibližně 0,18 s na snímek',
          bestFor:
            'Nejlepší pro: velké dávky, kde je průchodnost důležitější než poslední procento přesnosti.',
          description:
            'Prostý U-Net trénovaný na datasetu SpheroHQ a optimalizovaný na propustnost.',
        },
        segformer: {
          name: 'SegFormer',
          inferenceTime: 'Přibližně 0,20 s na snímek',
          bestFor:
            'Nejlepší pro: nejvyšší naměřenou přesnost na sferoidech ve světlém poli — 93 % IoU.',
          description:
            'Model založený na transformeru (SegFormer-B0): hierarchický enkodér s lehkým dekodérem z čistých MLP vrstev.',
        },
        mamba: {
          name: 'Mamba-UNet',
          inferenceTime: 'Přibližně 0,24 s na snímek',
          bestFor:
            'Nejlepší pro: snímky nepodobné trénovacím datům — jiná laboratoř, neznámá optika, ovlivnění léčivy či neobvyklé morfologie.',
          description:
            'U-Net s obousměrným stavovým (state-space) hrdlem, vybraný pro odolnost mimo trénovací distribuci.',
        },
        disintegration: {
          name: 'Rozpad sferoidů',
          inferenceTime:
            'Přibližně 0,70 s na snímek · bez prahu — rozhoduje argmax',
          bestFor: 'Používá: projekty s rozpadajícími se sferoidy.',
          description:
            'UNet++ s enkodérem EfficientNet-B5 predikující tři třídy — pozadí, koronu a husté jádro. Jádro je predikováno přímo, nikoli odvozeno, což teprve dělá podíl mimo jádro i index rozpadu důvěryhodnými. Je-li známa velikost pixelu snímku (ze souboru nebo z hlavičky projektu) a leží mezi 0,64 a 2,56 µm/px, snímek se převzorkuje na 1,28 µm/px, při kterých byl model ověřen, a obrysy se přenesou zpět na váš snímek.',
        },
        wound: {
          name: 'Hojení ran',
          inferenceTime: 'Přibližně 0,03 s na snímek',
          bestFor: 'Používá: projekty hojení ran.',
          description:
            'U-Net s enkodérem MiT-B5 pro binární segmentaci rány, 90 % IoU na externí testovací sadě. Uvnitř pracuje v rozlišení 256×256 a výsledek zvětšuje, což vysvětluje jeho rychlost i vyhlazení jemných detailů okraje.',
        },
        sperm: {
          name: 'Morfologie spermií',
          inferenceTime: 'Přibližně 0,30 s na snímek',
          bestFor:
            'Používá: projekty se spermiemi, jako výchozí. Měří tři části buňky — hlavičku, krček a bičík.',
          description:
            'Víceklasová instanční segmentace, která hlavičku, krček i bičík rovnou vytváří jako polyline pomocí extrakce kostry, nikoli prahovaných skvrn.',
        },
        spermTwoPart: {
          name: 'Morfologie spermií (hlavička + bičík)',
          inferenceTime:
            'Přibližně 0,30 s na snímek — stejné zpracování jako Morfologie spermií',
          bestFor:
            'Používá: projekty se spermiemi, pokud jej zvolíte místo výchozího. Pro materiál anotovaný a měřený jen jako hlavička a bičík, bez samostatného krčku.',
          description:
            'Stejná architektura jako Morfologie spermií, doladěná z tohoto modelu na spermiích anotovaných jen jako hlavička a bičík. Každá buňka se vrací jako dvě polyline — hlavička, která zde zahrnuje celou šroubovicovou část, navázaná na bičík — takže hranici mezi hlavičkou a bičíkem se model naučil a nevzniká přičtením krčku k sousední části.',
        },
        microtubule: {
          name: 'Mikrotubuly (V16)',
          inferenceTime:
            'Přibližně 0,6–2,5 s na snímek · práh je pevně 0,995 a uživatel jej nemění',
          bestFor: 'Používá: projekty s mikrotubuly. Pouze snímky IRM.',
          description:
            'Síť nnU-Net ResEnc-M predikuje popředí vláken a pak instancer omezený křivostí rozdělí popředí na jednotlivé osy, přičemž každé křížení řeší pod pevnou mezí křivosti. Trénováno výhradně na syntetických snímcích. Doba běhu roste s počtem vláken, nejen s velikostí snímku.',
        },
        microcapsule: {
          name: 'Mikrokapsle',
          inferenceTime: 'Přibližně 0,30 s na snímek',
          bestFor: 'Používá: projekty s mikrokapslemi.',
          description:
            'Kompaktní U-Net destilovaný z Meta SAM 3, doplněný watershedem pro oddělení dotýkajících se kapslí. Kapsle useknuté okrajem snímku se označí a z metrik vynechají.',
        },
        neuriteSoma: {
          name: 'Neurit / soma',
          inferenceTime:
            'Přibližně 12 s na snímek 2048 × 2048 · bez prahu — rozhoduje argmax',
          bestFor:
            'Používají: projekty s neurity a somaty. Jen fluorescence, tubulinový kanál.',
          description:
            'Ansámbl tří foldů nnU-Net v2 ResEnc-M, průměrovaný v prostoru logitů, s mirroring augmentací při inferenci a topologickým členem clDice, který drží tenké výběžky spojité místo přerušované. Na odložených datech Dice 0,832 pro neurity a 0,915 pro somata. Trénováno na konfokálních datech z Leiky při zhruba 0,180 µm/px — při poloviční velikosti pixelu se soma obvykle vrací rozdělená na dva kusy, takže si počty somat nejdřív ověřte.',
        },
        neuriteSomaMerged: {
          name: 'Neurit / soma (sloučené kanály)',
          inferenceTime:
            'Přibližně 2,6 s na snímek 1024 × 1024 · bez prahu — rozhoduje argmax',
          bestFor:
            'Používají: projekty s neurity a somaty, pokud ho zvolíte. Pro fluorescenční snímky, na nichž je buňka vidět až po spojení několika kanálů, s rozumně silným barvením.',
          description:
            'Ansámbl čtyř foldů nnU-Net v2 ResEnc-M, průměrovaný v prostoru logitů se zrcadlovou augmentací při inferenci. Před segmentací zaškrtnete jeden nebo více kanálů; každý se normalizuje na vlastní šum pozadí a kanály se sloučí maximem po pixelech do jednoho šedotónového obrazu, který síť vidí. Trénováno na 15 ručně opravených snímcích ze čtyř jamek při asi 0,18 µm/px. Každá jamka byla jednou držená stranou: Dice 0,843 neurit / 0,879 soma. To je skóre jednoho foldu; pro celý ansámbl už žádné držené snímky nezbyly. Při slabém barvení najde jen část neuritů a často žádná somata, proto takové snímky zkontrolujte v editoru. Označuje také velká neuklizená těla buněk jako somata, která anotátor mohl vynechat.',
        },
      },
      howToSelect: 'Výběr modelu',
      selectionSteps: {
        step1:
          'Otevřete projekt — model je nahoře, hned napravo od typu projektu',
        step2:
          'Nabídka obsahuje jen modely, které daný typ projektu umí, a začíná na tom nejpřesnějším',
        step3:
          'Vyberte snímky a klikněte na Segmentovat; použije se model daného projektu',
        step4:
          'Práh detekce je u každého modelu pevně daný — a dva modely žádný nemají, rozhoduje u nich argmax — takže pro jednotlivý běh není co nastavovat',
        step5: 'U vícekanálového videa zvolte, který kanál má model číst',
        step6:
          'Model může měnit jen vlastník projektu; spolupracovníci segmentují jeho volbou',
      },
      thresholdNote: 'Prahy detekce jsou pevně dané pro každý model.',
      thresholdNoteText:
        'V rozhraní žádné nastavení prahu není: každý model, který práh používá, pracuje s řezem, se kterým byl validován — u mikrotubulů je to 0,995 — a dva modely (Rozpad sferoidů, Neurit / soma) žádný práh nemají: rozhodují argmaxem. Ani klasický model pro neurity žádné nastavení nemá: řez si odvozuje ze šumu každého snímku. Snížení prahu nenajde více skutečných objektů — najde jich více se slabším důkazem, a na jiném než IRM kanálu výstup mikrotubulového modelu nesleduje obraz při žádném nastavení. Pokud detekce chybí, zkontrolujte raději vstupní kanál.',
      tip: 'Tip:',
      tipText:
        'Začněte výchozím modelem. Po CBAM-ResUNetu sáhněte, když jsou hranice důležitější než rychlost, a po Mamba-UNetu, když vaše snímky nevypadají jako ničí trénovací data.',
    },

    // Průběh segmentace
    segmentationProcess: {
      title: 'Průběh segmentace',
      description:
        'Segmentace běží na pozadí ve frontě, takže během zpracování dávky můžete dál pracovat. Průběh vidíte živě.',
      queueBased: 'Zpracování ve frontě',
      queueDescription: 'Fronta je stavěná na velké dávky:',
      queueFeatures: {
        realTime:
          'Živý stav: průběh chodí přes WebSocket a zálohuje jej HTTP dotazování, takže výpadek spojení úlohu nezastaví',
        batch: 'Dávkové zpracování: až 10 000 snímků v jednom odeslání',
        priority:
          'Spravedlivé řazení: uživatelé nedávno obsloužení jdou dozadu, takže jedno dlouhé video nezabere celou GPU',
        recovery:
          'Zotavení: přerušená práce se zopakuje místo ztráty a chyba se vypíše',
      },
      workflow: 'Postup',
      workflowSteps: {
        step1: 'Nahrajte do projektu snímky nebo videa',
        step2:
          'Vyberte snímky ke zpracování, nebo nevybírejte nic a zpracují se všechny',
        step3:
          'Klikněte na Segmentovat — použije se model projektu, není co vybírat',
        step4: 'U vícekanálového videa zvolte kanál, který má model číst',
        step5: 'Sledujte průběh na ukazatelích stavu',
        step6:
          'Otevřete libovolný snímek v editoru a výsledek zkontrolujte či opravte',
      },
      polygonTypes: 'Co modely vytvářejí',
      polygonDescription: 'Dva druhy geometrie podle modelu:',
      polygonTypesList: {
        external: 'Vnější polygony: obrys objektu — sferoidy, rány, kapsle',
        internal:
          'Vnitřní polygony: otvory uvnitř objektu, odečtené od jeho plochy',
        polyline:
          'Polyline: otevřené křivky s délkou, ale bez plochy, které vytvářejí modely mikrotubulů a spermií',
      },
      processingNote: 'Doba zpracování závisí na modelu:',
      processingTimes:
        'model hojení ran zabere zhruba 0,03 s na snímek a sferoidové modely 0,2–0,4 s, zatímco model mikrotubulů asi 0,6–2,5 s na snímek, protože oddělení jednotlivých vláken je ta nákladná část.',
    },

    // Editor
    segmentationEditor: {
      title: 'Segmentační editor',
      description:
        'Místo, kde výsledky kontrolujete a opravujete. Režimy úprav (některé jen v typech projektů, kterým slouží), plné ovládání klávesnicí a panely, které se mění podle typu projektu.',
      editingModes: 'Režimy úprav',
      modes: {
        view: {
          title: 'Prohlížení (V)',
          description:
            'Vybírání, posun a přiblížení. Kliknutí na tvar jej vybere a přepne do úpravy vrcholů.',
        },
        editVertices: {
          title: 'Úprava vrcholů (E)',
          description:
            'Tažením vrcholů doladíte hranici. Pravým tlačítkem vrchol smažete. Vyžaduje vybraný tvar.',
        },
        addPoints: {
          title: 'Přidání bodů (A)',
          description:
            'Vloží vrcholy, prodlouží polyline od bližšího konce nebo spojí dvě polyline koncem ke konci. Vyžaduje vybraný tvar.',
        },
        createPolygon: {
          title: 'Nový polygon (N)',
          description:
            'Naklikáte uzavřený tvar; kliknutím poblíž prvního bodu jej uzavřete. Nejméně tři body.',
        },
        createPolyline: {
          title: 'Nová polyline (P)',
          description:
            'Naklikáte otevřenou křivku pro mikrotubulus nebo část spermie. Ukončíte klávesou Enter nebo dvojklikem.',
        },
        sliceMode: {
          title: 'Řez (S)',
          description:
            'Rozdělí tvar čárou zadanou dvěma kliknutími. Funguje na uzavřených polygonech i na polyline. Větší polovina zůstane původním tvarem (i se stopou, pokud ji má); obě poloviny si ponechají, zda jde o obrys, nebo otvor, jeho třídu i typový label.',
        },
        erasePolyline: {
          title: 'Guma (X)',
          description:
            'Jen v projektech mikrotubulů. Táhněte přes mikrotubuly: část pod gumou mizí už během tahu a přejetím prostředku se mikrotubul rozdělí na dva — nic není třeba vybírat. Poloměr (v pixelech obrázku) nastavíte posuvníkem v horní liště nebo klávesami [ a ]. Nejdelší kus si ponechá stopu, název a barvu mikrotubulu; ostatní kusy se stanou novými mikrotubuly v tomto snímku. Typový label si ponechají všechny kusy. Sledovaný mikrotubul smazaný celý se odstraní jen z tohoto snímku, a to na serveru, takže to nelze vrátit zpět. Je-li segmentačním zdrojem videa kanál přidaný jako jeden obrázek otištěný na jeho snímky, uložení zkopíruje snímek i do ostatních snímků, které ten obrázek pokrývá, takže se řez projeví i v nich. Esc tah zruší; vše ostatní, co tah udělá, je jeden krok zpět.',
        },
        deletePolygon: {
          title: 'Mazání (D)',
          description:
            'Klikněte nebo táhněte přes tvary: vše, čeho se tah dotkne, vybledne a po puštění tlačítka se smaže. Esc tah zruší. Zpět vrátí tvary bez tracku. Sledované mikrotubuly se mažou na serveru a vrátit nejdou, proto se editor nejdřív jednou za všechny zeptá, zda je odstranit z tohoto snímku, nebo z celého videa. Režim zůstává aktivní.',
        },
      },
      keyFeatures: 'Co editor nabízí',
      features: {
        undoRedo:
          'Zpět a Znovu pro geometrii i vlastnosti tvarů. Historie je pro každý snímek zvlášť a při změně snímku se resetuje.',
        saving:
          'Ukládá se výslovně: tlačítkem Uložit nebo klávesou Ctrl+S. Při odchodu drobečkovou navigací, tlačítkem Kymografy nebo položkou Zobrazit kymograf s neuloženými úpravami se editor zeptá, zda je nejdřív uložit.',
        zoomPan:
          'Přiblížení k ukazateli myši, posun tažením a přizpůsobení snímku klávesou R nebo 0. Obrysy, body i jejich zvýraznění mají na obrazovce od přiblížení 0,7× výše stejnou velikost; při větším oddálení se obrysy ztenčují, aby nezakryly velký snímek zobrazený zmenšeně. Při jakémkoli přiblížení lze snímek posunout tak, aby se kterýkoli jeho okraj dostal až doprostřed zobrazení.',
        polygonManagement:
          'Seznam tvarů s vícenásobným výběrem, skrýváním, přejmenováním a mazáním.',
        keyboardShortcuts:
          'Plné ovládání klávesnicí — seznam zobrazíte klávesou H nebo ?.',
        realTimeFeedback:
          'Pokyny k aktuálnímu režimu přímo na plátně a průběžný počet tvarů a vrcholů.',
      },
      shortcuts: 'Klávesové zkratky',
      shortcutCategories: {
        modes: 'Režimy',
        actions: 'Akce',
        view: 'Zobrazení',
      },
      shortcutsList: {
        v: 'Režim prohlížení',
        e: 'Úprava vrcholů',
        a: 'Přidání bodů',
        n: 'Nový polygon',
        p: 'Nová polyline',
        s: 'Řez',
        d: 'Mazání tvarů',
        x: 'Guma (projekty mikrotubulů)',
        brackets: 'Poloměr gumy menší / větší',
        tab: 'Procházení režimů',
        ctrlZ: 'Zpět',
        ctrlY: 'Znovu',
        ctrlS: 'Uložit',
        delete: 'Smazat vybraný tvar',
        enter: 'Dokončit rozpracovanou polyline',
        escape: 'Zrušit a vrátit se do prohlížení',
        zoom: 'Přiblížit a oddálit',
        reset: 'Přizpůsobit snímek pohledu',
        pan: 'Držte a táhněte pro posun v libovolném režimu',
        help: 'Zobrazit seznam zkratek',
      },
      workingWithPolygons: 'Práce s tvary',
      polygonSteps: {
        step1: 'Kliknutím vyberte tvar',
        step2: 'Přepněte do režimu odpovídajícího zamýšlené změně',
        step3: 'Proveďte změnu myší',
        step4:
          'V seznamu vpravo tvary skrývejte, přejmenovávejte, vybírejte hromadně nebo mažte',
        step5: 'Uložte klávesou Ctrl+S',
      },
      saveNote: 'Průběžné automatické ukládání neexistuje.',
      saveNoteText:
        'Práce se uloží jen po stisku Uložit nebo Ctrl+S, případně volbou „Uložit a odejít“, když se na to zeptá drobečková navigace, tlačítko Kymografy nebo položka Zobrazit kymograf. Přechod na jiný snímek nebo obrázek neukládá — neuložené úpravy aktuálního snímku se zahodí. Pokud se snímek na serveru po otevření změnil (doběhlo trackování nebo ho uložil někdo jiný), uložení se odmítne a nabídne se nové načtení: přepsání by mohlo smazat trackované mikrotubuly na ostatních snímcích. U videa odstranění trackovaného tvaru a uložení odstraní tvar ze všech snímků.',
      typeSpecific: 'Co se mění podle typu projektu',
      typeSpecificList: {
        microtubules:
          'Mikrotubuly: panel instancí se stabilními barvami podle stopy, vlastní typové štítky, přiřazení celé stopě, propagace do následujících snímků nebo do dalších obrázků projektu, mazání stopy a tlačítko Kymografy, které otevře editor kymografu.',
        sperm:
          'Spermie: panel instancí, kde před kreslením zvolíte aktivní buňku a část, plus přeřazení z kontextové nabídky.',
        disintegration:
          'Rozpadající se sferoidy: husté jádro se vykresluje zeleně. Podíl mimo jádro i index rozpadu se počítají až při exportu.',
      },
    },

    kymographs: {
      title: 'Editor kymografu',
      description:
        'Každý sledovaný mikrotubul (jedno trackId) má jeden kymograf: jeden řádek pro každý snímek videa, vzorkovaný podél mikrotubulu. V editoru kymografu opravíte, co detekoval KymoButler, dokreslíte, co přehlédl, a výsledek uložíte; export pak měří to, co jste uložili.',
      opening: 'Jak ho otevřít',
      openingList: {
        projectPage:
          'Ze stránky projektu: přepněte na Kymografy a klikněte na kartu.',
        videoEditor:
          'Z video editoru (režim videa, projekt s mikrotubuly): tlačítko Kymografy otevře vybraný mikrotubul, pokud je sledovaný, jinak první. Tlačítko Video editor v editoru kymografu vás vrátí na snímek řádku, na který jste naposledy ukázali myší, jinak na první snímek mikrotubulu.',
        contextMenu:
          'Klikněte pravým tlačítkem na polylajn a zvolte Zobrazit kymograf.',
        untracked:
          'Polylajn bez stopy se otevře jen pro čtení: jeho kymograf i detekci si prohlédnete, ale jeho trajektorie nelze uložit. Pokud už stopu má, když se editor otevírá, editor otevře rovnou tuto stopu.',
        precomputed:
          'Kymografy se počítají na pozadí, jakmile je video sledované, takže mikrotubul se obvykle otevře rovnou se svým kymografem. Když ještě hotový není, editor ukáže zvětšenou miniaturu mikrotubulu s nápisem Počítám kymograf…, dokud nedorazí celý kymograf. Při výchozí Šířce linie 1 se mikrotubuly těsně před a za otevřeným načtou předem, takže předchozí / další se ukáže hned.',
      },
      editing: 'Úpravy trajektorií',
      editingList: {
        tools:
          'Nástroje jsou na liště vlevo od kymografu, stejně jako ve video editoru: V vybírá, P kreslí (kliknutím přidáte bod, dvojklikem nebo Enterem kreslení dokončíte, Esc ho zruší; když začnete na konci vybrané trajektorie, prodloužíte ji odtud), S rozdělí trajektorii stejně jako Rozřezat ve video editoru (klikněte na trajektorii a pak na dva body úsečky přes ni; Esc vrací o krok zpět), J spojí dvě trajektorie, D smaže trajektorii, na kterou kliknete. Tab a Shift+Tab přepínají nástroje, když je fokus na stránce, na kymografu nebo na liště (jinde Tab jako obvykle přesune fokus), a uprostřed kreslení, spojování či řezu nedělají nic; další kliknutí na aktivní nástroj vrátí Výběr. (Do prosince 2026 kreslilo D a spojovalo M.)',
        vertices:
          'Vrchol vybrané trajektorie přesunete tažením a smažete kliknutím pravým tlačítkem; Shift+kliknutím na úsek vybrané trajektorie vrchol vložíte.',
        firstEdit:
          'První úprava detekované trajektorie ji převede na kotevní body (Ramer–Douglas–Peucker, tolerance 0,5 sloupce) a označí ji jako upravenou (dlouhé čárky); trajektorie, kterou nakreslíte, je ruční (krátké čárky); detekované trajektorie zůstávají plné.',
        rules:
          'Každý bod trajektorie leží na pozdějším snímku než bod před ním, body zůstávají na kymografu a trajektorie má vždy aspoň 2 body.',
        splitMerge:
          'Spojení napojí dvě trajektorie v bodech, na které kliknete, v libovolném pořadí: dřívější do jejího bodu, pozdější od jejího bodu dál, takže žádný snímek nikdy nenese dva body.',
        redetect:
          'Znovu detekovat po potvrzení nahradí všechny trajektorie, a to jako jeden krok, který lze vrátit. Min. intenzita v editoru platí jen pro Znovu detekovat.',
        metrics:
          'Tabulka měří vaše trajektorie stejným kódem jako detekované (vyhlazení přes 2,5 snímku, pauza je nejvýše 0,10 sloupce za snímek, běh trvá aspoň 6 snímků) poté, co doplní každý snímek mezi vašimi body lineární interpolací. Používá šířku linie, redukci napříč šířkou a šířku intenzity nastavené v editoru. CSV rychlostí stáhne tato čísla; dokud tabulka ukazuje Aktualizuji…, je tlačítko neaktivní, než se vaše trajektorie znovu změří. Sloupec Kraj ukazuje ← → ↔, když trajektorie dosáhne levého nebo pravého konce kymografu, a ↑ ↓ ↕, když dosáhne prvního nebo posledního snímku (do 5 snímků): její běh pak useklo zorné pole nebo konec záznamu.',
        display:
          'Zobrazení v postranním panelu funguje jako ve video editoru: Vyhlazovat obraz, histogram s Auto, Min a Max, Jas, Kontrast a Resetovat. Kymograf se kreslí ve vašem prohlížeči z jeho surových intenzit, v barvě kanálu. Min, Max, Jas a Kontrast si tento prohlížeč pamatuje pro každého uživatele, video a kanál, odděleně od nastavení video editoru, Vyhlazovat obraz pro všechny kymografy; dokud je nezměníte, Min a Max pokrývají celý rozsah intenzit kymografu od nejtmavší po nejsvětlejší, stejně jako ve video editoru. Když server surové intenzity nepošle, Min a Max nejsou k dispozici a Jas, Kontrast a Vyhlazovat obraz působí na obrázek ze serveru.',
        hide: 'Ikona oka na liště a v sekci Trajektorie (klávesa T) trajektorie skryje, abyste viděli kymograf pod nimi; pruhy změněných snímků zůstanou. Výběr nástroje je znovu zobrazí; Delete, Zpět a Znovu při skrytých trajektoriích nefungují, protože by měnily čáry, které nevidíte. Volbu si pamatuje tento prohlížeč.',
      },
      shortcutGroups: {
        tools: 'Nástroje',
        actions: 'Úpravy',
        view: 'Zobrazení',
        navigation: 'Navigace',
      },
      shortcutsList: {
        select: 'Výběr',
        draw: 'Kreslit nebo prodloužit trajektorii',
        split: 'Rozdělit',
        merge: 'Spojit',
        deleteTrajectory: 'Smazat vybranou trajektorii',
        undo: 'Zpět',
        redo: 'Znovu',
        save: 'Uložit',
        finish: 'Dokončit kreslení',
        cancel: 'Zrušit kreslení, spojování nebo řez',
        deleteTool: 'Nástroj Smazat',
        cycleTools: 'Další / předchozí nástroj',
        zoom: 'Přiblížit / oddálit, přizpůsobit',
        toggleTrajectories: 'Zobrazit nebo skrýt trajektorie',
        help: 'Klávesové zkratky',
        prevNext: 'Předchozí / další mikrotubul',
      },
      saving: 'Ukládání a sdílení',
      savingList: {
        perChannel:
          'Trajektorie se ukládají zvlášť pro každé video, mikrotubul a kanál.',
        shared:
          'Uložená sada patří projektu: vlastník i každý spolupracovník, který sdílení přijal, vidí a upravuje tutéž sadu.',
        inFlight:
          'Uložení uloží ten stav, který jste ukládali. Úprava nebo krok zpět provedený během ukládání zůstane neuložený a druhé uložení počká na první.',
        conflict:
          'Pokud stejný kymograf po vašem otevření uložil někdo jiný nebo se mikrotubul ve videu změnil, vaše uložení nebo Přijmout se odmítne a nabídne se nové načtení; nic se nepřepíše.',
        unsaved:
          'Přepnutí mikrotubulu, kanálu nebo stránky s neuloženými úpravami se nejdřív zeptá: Uložit a pokračovat, Zahodit změny nebo Zrušit; zeptá se i zavření karty, a to i tehdy, když uložení ještě nedorazilo na server.',
        revert:
          'Vrátit na automatické smaže uloženou sadu; kymograf se vrátí k automatické detekci.',
      },
      reviewNote: 'Když se segmentace změní',
      reviewNoteText:
        'Každé sledování dá každému mikrotubulu nové trackId a může se později samo zopakovat; pokaždé uložené úpravy následují mikrotubul, jehož polylajny jsou shodné aspoň v 90 % snímků. Pokud se jeho geometrie na některých snímcích změnila (počítají se i snímky, kde chyběl), sada se označí Ke kontrole, změněné snímky se zvýrazní a sloupce se přeškálují, když se změnila jeho délka; Přijmout (nebo uložení) to potvrdí. Bez shody se úpravy přesunou do seznamu Osiřelé úpravy, kde je připojíte k mikrotubulu nebo smažete. Pokud se jejich mikrotubul později vrátí (jeho polylajny se obnoví), nelze ho na tom kanálu uložit, dokud k němu úpravy nepřipojíte nebo je nesmažete. Zatímco se video segmentuje nebo sleduje, jsou tam uvedeny i úpravy, jejichž mikrotubul dočasně chybí: připojit je půjde až po dokončení a obvykle svůj mikrotubul najdou samy. Úpravy v seznamu Osiřelé úpravy se nikdy neexportují.',
      projectPage: 'Kymografy na stránce projektu',
      projectPageText:
        'Projekty s mikrotubuly, které mají aspoň jedno sledované video, nabízejí přepínač Snímky / Kymografy. Volba se drží v adrese a pro každý projekt se pamatuje v tomto prohlížeči. Každé video má sekci s počty snímků, mikrotubulů, upravených a ke kontrole a s kartou pro každý mikrotubul, 30 najednou (Zobrazit další přidá dalších 30); kanál se volí jednou pro celý projekt. Mikrotubuly videa se načtou, až se jeho sekce přiblíží k obrazovce, vždy jedno video po druhém; do té doby drží jeho místo šedé zástupné karty. Náhledy se vykreslí na pozadí, když jsou poprvé potřeba, a objeví se bez nového načtení; uložené trajektorie jsou do nich zakreslené.',
      export: 'Export',
      exportList: {
        allTracks:
          'Export obsahuje každý sledovaný mikrotubul, nejvýše 300 na video (nesledovaná videa: polylajny prvního snímku, který nějaké má, nejvýše 60).',
        savedSets:
          'Uložená sada (i ta, která čeká na kontrolu) se exportuje tak, jak je uložená; práh rychlosti 0,01 µm/s a minimální intenzita platí jen pro automatickou detekci. Osiřelé úpravy se neexportují, stejně jako úpravy, jejichž mikrotubul v aktuální segmentaci není (video, které se znovu segmentuje nebo sleduje).',
        retrack:
          'Pokud se video během exportu znovu sleduje, mikrotubuly, které změnily identitu, v exportu chybějí, včetně uložených úprav: exportujte znovu.',
        measurement:
          'Export měří každou trajektorii, uloženou i detekovanou, při šířce intenzity 5 se šířkou linie a redukcí z dialogu; tabulka v editoru používá nastavení editoru.',
        setChannels:
          'Kanál exportovaný jen proto, že na něm byla uložena sada, uvádí jen mikrotubuly, které tam sadu mají.',
        columns:
          'Nové sloupce: trackId, source (auto, edited, manual) a set_status (auto, saved, needs_review); start_frame a end_frame jsou skutečná čísla snímků počítaná od 0.',
        frameSelection:
          'U sledovaných videí výběr snímků určuje jen to, která videa se exportují; jejich kymografy vždy použijí všechny snímky. Profily intenzity výběr dodrží.',
        snr: 'SNR se nyní čte podél každé trajektorie v jejím vlastním subpixelovém sloupci, u detekovaných i uložených trajektorií stejně, takže není srovnatelné s exporty z doby před touto změnou.',
      },
    },

    // Export
    exportFeatures: {
      title: 'Export',
      description:
        'Exporty běží na pozadí a po dokončení se samy stáhnou. Na uživatele běží vždy jen jeden; výsledkem je jediný ZIP.',
      trackingWait:
        'Videa mikrotubulů a filopodií se sledují napříč snímky, jakmile je segmentovaný jejich poslední snímek; u dlouhého videa to trvá minuty. Jakmile je segmentovaný kterýkoli jeho snímek, export, který video zahrnuje, počká, až jeho sledování skončí, a řádek s průběhem to oznámí; po dvou hodinách skončí a požádá o nový export. Stránka projektu tato videa po dobu čekání vypisuje. Video, jehož sledování selhalo, se exportuje bez ID stop (a u mikrotubulů bez rychlostí růstu) a export to oznámí.',
      packageContents: 'Co balíček obsahuje',
      contents: {
        originalImages: {
          title: 'Původní snímky',
          description: 'Soubory, které jste nahráli, beze změny.',
        },
        visualizations: {
          title: 'Vizualizace',
          description:
            'Vykreslené překryvy s očíslovanými tvary, v barvách, tloušťce čar a průhlednosti podle vaší volby.',
        },
        annotations: {
          title: 'Anotace',
          description:
            'Strojově čitelná geometrie ve zvolených formátech — a u projektů s mikrotubuly navíc soubory ImageJ a CVAT, které jsou vždy součástí.',
        },
        metrics: {
          title: 'Metriky',
          description:
            'Sešit, jehož listy závisejí na typu projektu, ve formátu XLSX, CSV nebo JSON.',
        },
      },
      annotationFormats: 'Formáty anotací',
      formats: {
        coco: 'COCO: standardní formát pro detekční frameworky. Polygony s otvory se exportují jako RLE masky.',
        yolo: 'YOLO: ohraničující obdélníky, polygon je v komentářovém řádku. Otevřené polyline formát neumí, a proto se vynechávají.',
        json: 'Vlastní JSON: úplné souřadnice a metadata, u projektů se spermiemi včetně seskupení po buňkách.',
        imagej:
          'ImageJ RoiSet: ZIP, který se otevře přímo ve správci ROI ve Fiji, jedno ROI na vlákno a řez, obarvené podle třídy nebo stopy. Jen projekty s mikrotubuly, vždy součástí.',
        cvat: 'CVAT 1.1: polyline s identitou stopy jako atributem. Jen projekty s mikrotubuly, vždy součástí.',
      },
      calculatedMetrics: 'Metriky podle typu projektu',
      metricsDescription: 'Podoba sešitu závisí na tom, co měříte:',
      metricsTable: {
        projectType: 'Typ projektu',
        sheet: 'List a jeho obsah',
        spheroid:
          'Polygon Metrics + Summary — plocha, obvod, kruhovitost, Feretovy průměry, solidita a další, jeden řádek na tvar',
        spheroidInvasive:
          'Image Metrics — jeden řádek na snímek s podílem mimo jádro, indexem rozpadu, plochou jádra a invaze a panelem rozptylu',
        wound:
          'Polygon Metrics + Summary + WoundTimeSeries — křivka uzavírání rány s vloženým grafem',
        sperm:
          'Sperm Metrics — délka hlavičky, krčku, bičíku a celková, jeden řádek na buňku. Každý snímek se přepočítá vlastní velikostí pixelu (sloupec Pixel Size): z JPEGu nebo TIFFu Olympus cellSens se přečte při nahrání a hodnota zadaná při exportu platí pro snímky bez ní',
        microtubules:
          'Microtubule Metrics + Channel Totals + Track Growth — délka, intenzita po kanálech a u videí změna od předchozího pozorování téže mikrotubuly (px/snímek a µm/min), jeden řádek na snímek, vlákno a kanál; Track Growth dává každé sledované mikrotubule rychlost růstu, přímku proloženou její délkou v čase (µm/min, s R² a robustním odhadem)',
        microcapsule:
          'Microcapsule Metrics + Summary — jeden řádek na celou kapsli; kapsle useknuté okrajem se vynechávají',
        neurite:
          'neurite_metrics — Neurites (jeden řádek na primární neurit) a Somas (jeden řádek na tělo buňky, s vývojovým stadiem), oba listy potřebují velikost pixelu; Intensity (intenzita somat a neuritů na každém kanálu v surových hodnotách kamery, jeden řádek na snímek, kanál a třídu — velikost pixelu nepotřebuje; obyčejný PNG nebo JPG se počítá jako jeden kanál pojmenovaný image); a list README',
      },
      scaleTitle: 'Velikost pixelu a jednotky',
      scaleText:
        'Zadejte velikost pixelu v mikrometrech a všechny délky i plochy se převedou. Pole se předvyplní z kalibrace v souboru, pokud ji nese. Bez použitelné hodnoty se exportuje v pixelech, takže si zkontrolujte jednotky v záhlaví sloupců.',
      howToExport: 'Jak exportovat',
      exportSteps: {
        step1: 'Otevřete projekt a klikněte na Export',
        step2: 'Zvolte, které snímky zahrnout, nebo vezměte všechny',
        step3:
          'Nastavte velikost pixelu, chcete-li mikrometry, a vyberte barvy vizualizací',
        step4: 'Zaškrtněte potřebné formáty anotací a metrik',
        step5: 'Spusťte export a nechte jej běžet — průběh vidíte živě',
        step6: 'Po dokončení se ZIP stáhne sám',
      },
      exportNote: 'Neúspěch dílčí fáze export nezruší.',
      exportNoteText:
        'Volitelné fáze skončí jen varováním a zbytek balíčku se vytvoří. U intenzit mikrotubulů se navíc omezený běh zapíše přímo do balíčku, do metrics_status.json a do záhlaví průvodce metrikami — než se na list spolehnete, podívejte se tam.',
      flatFieldNote: 'Intenzity opravené na nerovnoměrné osvětlení',
      flatFieldNoteText:
        'Pokud se u videa při nahrání opravilo nerovnoměrné osvětlení, měří se všechny intenzity v listu Microtubule Metrics i v listech kymografů, včetně pozadí, v opravených snímcích, tedy v těch, které ukazuje editor. Sloupec flatFieldProfile (v listech kymografu flat_field_profile) uvádí použitý profil a tam, kde se nic neopravovalo, je prázdný. Hodnoty už osvětlením znovu nedělte. Sloupec relativeIllumination v listu Microtubule Metrics říká, kolik světla na mikrotubul dopadalo (1 = průměr snímku). Na tmavém okraji pole zůstávají intenzity i po opravě příliš nízké, proto před porovnáváním vynechte řádky s hodnotou pod 0,85. Tato hranice pochází z pěti měření na jednom mikroskopu, proto ověřte, že váš závěr nezávisí na její přesné hodnotě.',
    },

    // Automatizované eseje
    automatedEssays: {
      title: 'Automatizované eseje',
      description:
        'Dávkový test mikrotubulů, který stojí mimo systém projektů. Nahrajete složku záznamů jamek ve formátu Nikon ND2 a dostanete jeden řádek na vlákno: délku, intenzitu podél něj a jeho lokální pozadí.',
      howTo: 'Spuštění dávky',
      steps: {
        step1: 'Otevřete Automatizované eseje v nabídce pod svým profilem',
        step2:
          'Přetáhněte složku se soubory .nd2 na stránku, nebo použijte tlačítko pro výběr složky',
        channels:
          'Pokud má složka otázky ke svým kanálům, okno se na ně zeptá hned po nahrání; dokud neodpovíte, nic se nespustí. Složka bez otázek se spustí hned. Když server kanály zatím přečíst nedokáže, karta úlohy to uvede a běh se spustí sám, nebo karta nabídne otázky, jakmile to půjde',
        step3:
          'Vyčkejte — úlohy běží po jedné a seznam se sám obnovuje, dokud něco běží',
        step4:
          'Stáhněte ZIP, nebo tlačítkem Spustit znovu zpracujte tytéž soubory bez opětovného nahrávání. Spustit znovu nejdřív složku načte s odpověďmi, které úloha už má; když se nic dalšího neptá, běh se hned spustí, jinak se zeptá na kartě úlohy, a pokud dřívější odpovědi už nesedí, řekne proč',
      },
      results: 'Co dostanete zpět',
      resultsList: {
        csv: 'results.csv — jeden řádek na mikrotubulus hlavního kanálu s délkou, intenzitou podél něj a jeho pozadím. Je-li fluorescenční kanál krátká časová série, má každý mikrotubulus jeden řádek na snímek (sloupec tirf_frame). Sloupce 34–36 uvádějí kanál, ze kterého se četla intenzita, jeho kanál roztoku a soubor tohoto kanálu',
        failures:
          'failures.csv — každá jamka či pozice, kterou nešlo zpracovat, a proč. Zapisuje se vždy, i když je prázdný',
        focus:
          'focus_qc.csv — jeden řádek na pozici se skóre rozostření pro segmentovaný a měřený kanál. Stejný verdikt nese i results.csv u každého vlákna',
        overlays:
          'Překryvné obrázky pro každou pozici: jeden kontroluje segmentaci proti jejímu vlastnímu vstupu a pro každý měřený kanál jeden kontroluje měřený pás proti signálu',
        annotations:
          'Soubor JSON pro každou pozici s vytrasovanými osami vláken a jejich délkami',
        perChannel:
          'results_<KEY>.csv — další tabulka pro každý další měřený kanál, např. results_TIRF_640.csv pro TIRF 640, se stejnými řádky ve stejném pořadí jako results.csv. Každý kanál se čte podél týchž vytrasovaných vláken a bere kanál roztoku své vlastní vlnové délky; jeho skóre rozostření jsou ve focus_qc_<KEY>.csv',
        wells:
          'wells.csv — jeden řádek na každé nahrání jamky: její soubory, pozice a snímky, kanál, který jí chybí, a proč se neměřila, pokud se neměřila',
        runSettings:
          'run_settings.json — co o běhu rozhodlo: role každého kanálu a kdo ji určil, která tabulka obsahuje který kanál, a všechna upozornění zobrazená na kartě',
      },
      focusNote:
        'Příznak rozostření je pouze informativní — nic se nezahazuje.',
      focusNoteText:
        'Měří, jakou část snímku zabírá struktura zřetelně nad šumem, takže hustě pokryté pole může projít i rozostřené; chybuje směrem k zachování dat, ne k jejich zahození. Prahy byly odvozeny z jediného snímání, takže jiná expozice či kamera se ve sloupci reason ohlásí jako out_of_calibration — to je poznámka o prahu, ne o vašem snímku.',
      channelNote: 'Segmentuje se IRM, měří se fluorescence.',
      channelNoteText:
        'Model byl trénován na IRM, takže vlákna se trasují tam a každý fluorescenční kanál se čte podél těchto tras. K čemu kanál slouží, se určí z jeho názvu, ověřeného proti optické konfiguraci a světelné cestě mikroskopu; pořadí kanálů ani souborů nerozhoduje. Když to všechno nerozhodne, stránka se hned po nahrání zeptá, dřív než se cokoli spustí: na roli kanálu (název jako New, nebo TIRF 488 nahraný světelnou cestou IRM), na to, který kanál patří do results.csv, který kanál roztoku patří k měřenému kanálu, který záznam jamky nahrané dvakrát platí a zda se má změřit jamka, které nějaký kanál chybí. Má-li běh vlastní výchozí volbu (nejnižší vlnovou délku pro results.csv, žádný kanál roztoku), je předvybraná a označená jako návrh. Odpovědi se uloží k úloze a každé další spuštění je použije, dokud je složka přijímá; Odpovědět později nechá úlohu čekat. Jamku bez kanálu IRM nebo bez hlavního kanálu lze jen vynechat, protože z ní nejde nic změřit: stránka nabídne jen to a karta běhu vyjmenuje každou jamku, kterou odpověď vynechala. Běh, na který se nikdo neptal (například když volby při nahrání kanály pojmenovaly), takovou jamku ohlásí jako nezměřenou, místo aby ji segmentoval z něčeho jiného. Jamka může být jeden soubor se všemi kanály, nebo jeden soubor na kanál — ty se spárují podle označení jamky v názvech souborů.',
      mainChannelNote:
        'Je-li fluorescenčních kanálů víc, zvolíte, který bude v results.csv.',
      mainChannelNoteText:
        'Měří se každý fluorescenční kanál, každý do vlastní tabulky. results.csv, tabulka, kterou čtou dosavadní skripty, obsahuje kanál, který zvolíte po nahrání; předvybraná je nejnižší vlnová délka (TIRF 488 před TIRF 640) a karta běhu uvádí, který kanál to je. Kanál roztoku jiné vlnové délky dostane měřený kanál jen vaší odpovědí: když složka kanály roztoku má, ale žádný jeho vlnové délky, stránka se zeptá, který k němu patří, s návrhem „žádný“. Bez něj zůstane jeho sloupec roztoku prázdný a karta to uvádí.',
      retentionNote: 'Nahrané soubory se uklidí, výsledky ne.',
      retentionNoteText:
        'Vstupní soubory zůstávají 30 dní po každém běhu, takže lze každý běh zopakovat bez nového nahrávání. Běh je drží, dokud ho nesmažete, když v něm zůstal nahraný kanál nezměřený, když se zastavil kvůli kanálu bez role, nebo když nezměřil některou jamku, ať už z jakéhokoli důvodu. Výsledek zůstává, dokud úlohu nesmažete. Úloha, která čeká na odpovědi ke kanálům, drží soubory stejných 30 dní, počítáno od nahrání nebo poslední odpovědi; když zůstane bez odpovědi, vyprší a složku je třeba nahrát znovu.',
      flatFieldNote: 'Nerovnoměrné osvětlení se ve výchozím stavu opravuje.',
      flatFieldNoteText:
        'Pole TIRF je na okrajích tmavší, a proto běh změří osvětlení z vlastního kanálu roztoku a vydělí jím signal_minus_background a net_mean_intensity; sloupec flat_field_profile uvádí použitý profil a všechny ostatní sloupce zůstávají surové. Kanál bez použitelného kanálu roztoku zůstane neopravený a karta běhu to uvede. Když na stránce nahrávání vypnete Opravit nerovnoměrné osvětlení, dostanete prosté rozdíly; Spustit znovu volbu zachová.',
    },

    // Segmenter
    segmenter: {
      title: 'Segmenter',
      description:
        'Samostatný nástroj pro anotaci polygonů s vlastními datasety a paletou tříd, oddělený od projektů i od segmentačního editoru.',
      features: {
        datasets:
          'Zakládejte datasety a nahrávejte do nich statické snímky; jsou soukromé jen pro vás.',
        classes:
          'Definujte vlastní třídy s názvy a barvami. Smazání třídy polygony zachová a jen jim třídu odebere.',
        polygons:
          'Kreslete, upravujte a mažte uzavřené polygony a přiřazujte jim třídy. Překrývající se polygony jsou plně podporovány.',
        saving:
          'Ukládá se výslovně — tlačítkem nebo Ctrl+S — a je zablokované, pokud se stávající anotaci nepodařilo načíst, aby prázdné plátno nikdy nepřepsalo skutečnou práci.',
      },
      scopeNote: 'Zatím jen ruční anotace.',
      scopeNoteText:
        'Segmenter zatím neobsahuje žádné strojové učení: žádné předznačování, žádné aktivní učení ani export. Dostupný je na adrese /segmenter.',
    },

    // Sdílení
    sharedProjects: {
      title: 'Sdílení a spolupráce',
      description:
        'Projekt sdílejte s kolegy e-mailem nebo odkazem. Po přijetí se jim objeví na vlastní nástěnce.',
      sharingFeatures: 'Co sdílení umožňuje',
      features: {
        collaborative:
          'Společný přístup: spolupracovník může prohlížet, upravovat anotace, spouštět segmentaci, exportovat a označit projekt jako zkontrolovaný — ale nemůže ho přejmenovat ani měnit jeho typ či segmentační model, ty zůstávají vlastníkovi',
        emailInvite:
          'E-mailové pozvánky: sdílení funguje, ať už e-mail dorazí, nebo ne — doručení může trvat i několik minut',
        linkShare:
          'Sdílení odkazem: odkaz se naváže na toho, kdo jej přijme, volitelně s platností do určitého data',
        revokeAccess: 'Kdykoli odvolatelné, s okamžitým účinkem',
        multipleCollaborators:
          'Libovolný počet spolupracovníků, každý si projekt zařadí do vlastních složek',
      },
      howToShare: 'Jak sdílet',
      shareSteps: {
        step1: 'Otevřete projekt, který chcete sdílet',
        step2: 'Klikněte na Sdílet v nástrojové liště projektu',
        step3: 'Zadejte e-mail spolupracovníka, nebo vytvořte odkaz',
        step4: 'Odešlete pozvánku',
        step5:
          'Ve stejném dialogu sdílení spravujte i rušte; u každého vidíte jeho stav',
      },
      permissionsNote: 'Sdílení je pro spolupráci, ne jen pro čtení.',
      permissionsNoteText:
        'Spolupracovníci mohou anotace měnit a u videa mají jejich úpravy stejné důsledky napříč snímky jako ty vaše. Přejmenovat projekt, změnit jeho typ, sdílet jej dál nebo jej smazat může jen vlastník.',
    },

    // Public API
    publicApi: {
      title: 'Veřejné API',
      intro:
        'Vše, co modely umějí v aplikaci, je dostupné také skriptům a dalším programům přes verzované HTTP API. Pošlete jeden obrázek a dostanete segmentaci ve formátu, který si zvolíte. Nic se neukládá: nevzniká žádný projekt a obrázek je po odeslání odpovědi zahozen.',
      keyHeading: 'Získání klíče',
      keyStep1: 'Otevřete Nastavení → API.',
      keyStep2:
        'Klíč pojmenujte, případně mu nastavte platnost, a vytvořte ho.',
      keyStep3:
        'Hned si ho zkopírujte. Ukládá se pouze otisk klíče, takže ho už nebude možné zobrazit.',
      keyNoteLabel: 'Klíč nepatří do URL',
      keyNoteText:
        'Klíč posílejte pouze v hlavičce Authorization. Klíč vložený do URL je odmítnut a měli byste ho zrušit, protože URL končí v lozích.',
      requestHeading: 'První požadavek',
      requestText: 'Vypište modely a pak segmentujte obrázek:',
      formatsHeading: 'Výstupní formáty',
      formatsText: 'Formát zvolíte polem output_format:',
      formatCol: 'Formát',
      formatWhatCol: 'Co dostanete',
      formatJson:
        'Objekty jako JSON: polygony s jejich dírami, nebo polyline, v pixelech obrázku. Výchozí.',
      formatCoco: 'Anotace instancí ve formátu COCO.',
      formatMask:
        '16bitový obraz popisků: každý objekt má vlastní hodnotu pixelu a 0 je pozadí.',
      formatImagej: 'RoiSet.zip pro ImageJ / Fiji.',
      formatYolo:
        'Segmentační popisky YOLO v archivu zip. Jen pro modely s polygony.',
      modelsHeading: 'Modely a jejich parametry',
      modelsText:
        'K dispozici je všech třináct modelů. Ne každý model čte každý parametr: threshold a detect_holes platí jen pro některé a u ostatních jsou odmítnuty, proto se zeptejte GET /api/v1/models, co který model přijímá a vrací.',
      depthNoteLabel: '16bitové obrázky',
      depthNoteText:
        'Model pro mikrotubuly a oba modely pro neurity/somata používají 16bitový obrázek v plné hloubce. Pro všechny ostatní modely se 16bitový obrázek nejprve převede na 8 bitů a odpověď to uvede ve varování.',
      jobsHeading: 'Větší snímky a dávky',
      jobsText:
        'Požadavek na /segment drží spojení, dokud model nedoběhne. Pro snímek větší než 4096 × 4096 pixelů nebo pro mnoho snímků vytvořte job přes POST /api/v1/jobs: nahrání se vrátí okamžitě, stav jobu průběžně dotazujete a výsledek každého snímku si vyzvednete, až je hotový — výstupní formát volíte až tehdy. Job pojme až 20 snímků o velikosti až 8192 × 8192 pixelů (u modelu spheroid_disintegration 4096 × 4096) a jeho výsledky se uchovávají 24 hodin.',
      limitsHeading: 'Limity',
      limit1: 'Obrázky do 4096 × 4096 pixelů a 64 MiB.',
      limit2: '120 požadavků za minutu a 2 běžící segmentace na klíč.',
      limit3:
        'Jeden obrázek na požadavek. Videa, soubory ND2 a tracking jsou dostupné jen v aplikaci.',
      referenceHeading: 'Úplná reference',
      referenceText:
        'Každé pole, chybu a příklad najdete v interaktivní referenci; dokument OpenAPI popisuje tutéž smlouvu pro generátory kódu.',
      referenceDocs: 'Interaktivní reference',
      referenceOpenApi: 'Dokument OpenAPI',
    },

    // Řešení potíží
    troubleshooting: {
      title: 'Řešení potíží',
      description:
        'Problémy, na které lidé skutečně narážejí, a co je způsobuje.',
      table: {
        symptom: 'Projev',
        cause: 'Příčina a řešení',
      },
      items: {
        uploadRejected: {
          symptom: 'Soubor je odmítnut ještě před zahájením nahrávání',
          cause:
            'Samostatné snímky mají strop 20 MB. Větší TIFF se zpracuje jako stack a platí pro něj limit 100 GB — s výjimkou jednostránkového barevného TIFFu, který zůstává snímkem (do 512 MB). Názvy kanálů delší než 64 znaků se odmítají — vyexportujte data s kratšími popisky.',
        },
        darkFrames: {
          symptom: 'Snímky vypadají skoro černé',
          cause:
            'Data s vysokou bitovou hloubkou potřebují nastavit okno. Použijte posuvníky Min a Max pro daný kanál; každý kanál má okno vlastní.',
        },
        noDetections: {
          symptom: 'Model najde jen velmi málo',
          cause:
            'Zkontrolujte nejdřív kontrast a typ projektu — práh nikde nastavit nelze, každý model používá hodnotu, se kterou byl validován. Pokud typ projektu nabízí volbu modelu, může pomoci přesnější; pokud detekce nesledují nic v obraze, segmentuje se špatný kanál.',
        },
        wrongChannel: {
          symptom: 'Tvarů je dost, ale nesledují nic v obraze',
          cause:
            'Segmentuje se špatný kanál. Nastavte zdroj segmentace výslovně v seznamu kanálů; model mikrotubulů funguje jen na IRM.',
        },
        colorsChange: {
          symptom: 'Barvy objektů se mezi snímky mění',
          cause:
            'Sledování napříč snímky u toho kontejneru nedoběhlo. Barvy se řídí identitou stopy, takže nesledovaný snímek dostane nové.',
        },
        exportSlow: {
          symptom: 'Export stojí na 95 %',
          cause:
            'To je fáze komprese. U velkého projektu, zvlášť s kymografy, opravdu chvíli trvá.',
        },
        lostEdits: {
          symptom: 'Úpravy zmizely',
          cause:
            'Přechod na jiný snímek nebo obrázek neukládá a opětovná segmentace nahradí segmentaci snímku. Než přejdete dál, stiskněte Ctrl+S. Pokud bylo uložení odmítnuto, protože se snímek na serveru změnil, načtěte snímek znovu a úpravu zopakujte.',
        },
      },
      helpNote: 'Pořád nic?',
      helpNoteText:
        'Použijte tlačítko zpětné vazby a pošlete hlášení chyby nebo návrh — dorazí přímo ke správcům.',
    },

    // Navigace v patičce
    footer: {
      backToHome: 'Zpět na hlavní stránku',
      backToTop: 'Zpět nahoru',
    },
  },
  legal: {
    terms: {
      title: 'Podmínky použití',
      lastUpdated: 'Naposledy aktualizováno: leden 2025',
      disclaimer:
        'Používáním SpheroSeg souhlasíte s těmito podmínkami. Pečlivě si je prosím přečtěte.',
      sections: {
        acceptance: {
          title: '1. Přijetí podmínek',
          content:
            'Přístupem nebo používáním SpheroSeg ("Služba") souhlasíte, že budete vázáni těmito Podmínkami použití ("Podmínky") a všemi platnými zákony a předpisy. Pokud nesouhlasíte s některou z těchto podmínek, je vám zakázáno používat tuto službu. Tyto Podmínky představují právně závaznou smlouvu mezi vámi a SpheroSeg.',
        },
        useLicense: {
          title: '2. Licence k používání a povolené použití',
          content: 'Povolení k používání SpheroSeg je uděleno pro:',
          permittedUses: [
            'Osobní, nekomerční výzkumné účely',
            'Akademický a vzdělávací výzkum',
            'Vědecké publikace a studie',
            'Biomedicínský výzkum a analýzu',
          ],
          licenseNote:
            'Jedná se o udělení licence, nikoli převod vlastnictví. Službu nesmíte používat pro komerční účely bez výslovného písemného souhlasu.',
        },
        dataUsage: {
          title: '3. Používání dat a strojové učení',
          importantTitle: 'Důležité: Použití vašich dat',
          importantContent:
            'Nahráváním obrázků a dat do SpheroSeg souhlasíte s tím, že tato data použijeme ke zlepšení a trénování našich modelů strojového učení pro lepší přesnost segmentace.',
          ownershipTitle: 'Vlastnictví dat:',
          ownershipContent:
            'Zachováváte si vlastnictví všech dat, která do SpheroSeg nahrajete. Nicméně používáním naší služby nám udělujete povolení k:',
          permissions: [
            'Zpracování vašich obrázků pro analýzu segmentace',
            'Používání nahraných dat (v anonymizované formě) ke zlepšení našich ML algoritmů',
            'Zvyšování přesnosti modelů prostřednictvím kontinuálního učení',
            'Vývoji nových funkcí a schopností segmentace',
          ],
          protectionNote:
            'Všechna data používaná pro trénování ML jsou anonymizována a zbavena identifikačních informací. Vaše surová data nesdílíme s třetími stranami bez výslovného souhlasu.',
        },
        userResponsibilities: {
          title: '4. Povinnosti uživatele',
          content: 'Souhlasíte s tím, že:',
          responsibilities: [
            'Budete službu používat pouze k zákonným účelům',
            'Budete respektovat práva duševního vlastnictví',
            'Nebudete se pokoušet o reverzní inženýrství nebo kompromitování služby',
            'Při vytváření účtu poskytnete přesné informace',
            'Budete udržovat zabezpečení vašich přihlašovacích údajů',
          ],
        },
        serviceAvailability: {
          title: '5. Dostupnost služby a omezení',
          content:
            'Ačkoli se snažíme udržovat kontinuální dostupnost služby, SpheroSeg je poskytována "tak jak je" bez jakýchkoli záruk. Nezaručujeme nepřerušený přístup a služba může podléhat údržbě, aktualizacím nebo dočasné nedostupnosti.',
        },
        limitationLiability: {
          title: '6. Omezení odpovědnosti',
          content:
            'SpheroSeg, její vývojáři nebo přidružené společnosti nenesou v žádném případě odpovědnost za jakékoli nepřímé, náhodné, zvláštní, následné nebo trestní škody, včetně, ale nejen, ztráty dat, zisků nebo obchodních příležitostí vyplývajících z vašeho používání služby.',
        },
        privacy: {
          title: '7. Ochrana soukromí a dat',
          content:
            'Vaše soukromí je pro nás důležité. Prosím, prostudujte si naše Zásady ochrany osobních údajů, které upravují způsob, jakým shromažďujeme, používáme a chráníme vaše osobní informace a výzkumná data.',
        },
        changes: {
          title: '8. Změny podmínek',
          content:
            'Vyhrazujeme si právo kdykoli tyto Podmínky upravit. Změny nabydou účinnosti okamžitě po zveřejnění. Vaše pokračující používání služby představuje přijetí upravených Podmínek.',
        },
        termination: {
          title: '9. Ukončení',
          content:
            'Kterákoli strana může tuto smlouvu kdykoli ukončit. Po ukončení okamžitě zanikne vaše právo na přístup ke službě, ačkoli tyto Podmínky zůstávají v platnosti ohledně předchozího použití.',
        },
        governingLaw: {
          title: '10. Rozhodné právo',
          content:
            'Tyto Podmínky se řídí a vykládají v souladu s platnými zákony. Všechny spory budou řešeny prostřednictvím závazného arbitráže nebo u příslušných soudů.',
        },
      },
      contact: {
        title: 'Kontaktní informace:',
        content:
          'Pokud máte otázky ohledně těchto Podmínek, kontaktujte nás na prusek@utia.cas.cz',
      },
      navigation: {
        backToHome: 'Zpět domů',
        privacyPolicy: 'Zásady ochrany osobních údajů',
      },
    },
    privacy: {
      title: 'Zásady ochrany osobních údajů',
      lastUpdated: 'Naposledy aktualizováno: leden 2025',
      disclaimer:
        'Vaše soukromí je pro nás důležité. Tyto zásady vysvětlují, jak shromažďujeme, používáme a chráníme vaše data.',
      sections: {
        introduction: {
          title: '1. Úvod',
          content:
            'Tyto Zásady ochrany osobních údajů vysvětlují, jak SpheroSeg ("my", "nás", "naše") shromažďuje, používá, chrání a sdílí vaše informace při používání naší platformy pro segmentaci a analýzu mikroskopických snímků. Používáním naší služby souhlasíte s praktikami týkajícími se dat popsanými v těchto zásadách.',
        },
        informationCollected: {
          title: '2. Informace, které shromažďujeme',
          content:
            'Shromažďujeme informace, které nám přímo poskytujete při vytváření účtu, nahrávání obrázků, vytváření projektů a interakci s našimi službami.',
          personalInfo: {
            title: '2.1 Osobní informace',
            items: [
              'Jméno a e-mailová adresa',
              'Přidružení k instituci nebo organizaci',
              'Přihlašovací údaje a preference účtu',
              'Kontaktní informace pro žádosti o podporu',
            ],
          },
          researchData: {
            title: '2.2 Výzkumná data a obrázky',
            ownershipTitle: 'Vaše výzkumná data',
            ownershipContent:
              'Zachováváte si plné vlastnictví všech obrázků a výzkumných dat, která do SpheroSeg nahrajete. Nikdy si nenárokujeme vlastnictví vašeho obsahu.',
            items: [
              'Obrázky, které nahrajete k analýze',
              'Metadata projektů a nastavení',
              'Výsledky segmentace a anotace',
              'Parametry analýzy a vlastní konfigurace',
            ],
          },
          usageInfo: {
            title: '2.3 Informace o používání',
            items: [
              'Protokolová data a časové značky přístupu',
              'Informace o zařízení a typu prohlížeče',
              'Vzory používání a interakce s funkcemi',
              'Metriky výkonu a hlášení chyb',
            ],
          },
        },
        mlTraining: {
          title: '3. Strojové učení a zlepšování dat',
          importantTitle: 'Důležité: Použití vašich dat pro trénování AI',
          importantIntro:
            'Pro kontinuální zlepšování našich algoritmů segmentace můžeme používat nahrané obrázky a data k trénování a vylepšování našich modelů strojového učení.',
          controlTitle: 'Máte plnou kontrolu nad svými daty:',
          controlContent:
            'Při vytváření účtu si můžete vybrat, zda povolíte použití vašich dat pro trénování ML. Tyto preference můžete kdykoli změnit.',
          manageTitle: 'Pro správu vašeho souhlasu:',
          manageContent:
            'Přejděte do Nastavení → záložka Soukromí ve vašem přehledu. Tam můžete povolit nebo zakázat souhlas s trénováním ML a vybrat konkrétní účely (zlepšení algoritmů, vývoj funkcí), pro které mohou být vaše data použita.',
          howWeUse: {
            title: 'Jak používáme vaše data pro ML:',
            items: [
              'Trénování modelu: Obrázky se používají k trénování algoritmů segmentace pro lepší přesnost',
              'Vylepšení algoritmů: Vaše opravy segmentace pomáhají zlepšit automatickou detekci',
              'Vývoj funkcí: Vzory používání vedou vývoj nových analytických nástrojů',
              'Zajištění kvality: Data pomáhají validovat a testovat nové verze modelů',
            ],
          },
          protection: {
            title: 'Ochrana dat při trénování ML:',
            items: [
              'Anonymizace: Všechna data jsou anonymizována před použitím při trénování ML',
              'Odstranění metadat: Osobní a institucionální identifikační informace jsou odstraněny',
              'Bezpečné zpracování: Trénování probíhá v bezpečných, izolovaných prostředích',
              'Žádná distribuce surových dat: Vaše původní obrázky nejsou nikdy sdíleny s třetími stranami',
            ],
          },
        },
        howWeUse: {
          title: '4. Jak používáme vaše informace',
          content: 'Shromážděné informace používáme k:',
          purposes: [
            'Poskytování a udržování služeb segmentace',
            'Zpracování vašich obrázků a generování výsledků analýzy',
            'Zlepšování našich algoritmů a vývoji nových funkcí',
            'Komunikaci s vámi ohledně vašeho účtu a aktualizací',
            'Poskytování technické podpory a řešení problémů',
            'Dodržování právních povinností a ochraně našich práv',
          ],
        },
        dataSecurity: {
          title: '5. Zabezpečení a ochrana dat',
          content: 'Implementujeme robustní bezpečnostní opatření včetně:',
          measures: [
            'Šifrování dat při přenosu a v klidu',
            'Pravidelné bezpečnostní audity a hodnocení zranitelností',
            'Kontroly přístupu a autentizační systémy',
            'Bezpečné zálohování a postupy obnovy po havárii',
            'Školení zaměstnanců v oblasti bezpečnosti a omezení přístupu',
          ],
        },
        dataSharing: {
          title: '6. Sdílení dat a třetí strany',
          noSaleStatement:
            'Neprodáváme vaše osobní informace ani výzkumná data.',
          sharingContent:
            'Informace můžeme sdílet pouze v těchto omezených případech:',
          circumstances: [
            'S vaším výslovným souhlasem',
            'Pro dodržení právních povinností nebo soudních příkazů',
            'S důvěryhodnými poskytovateli služeb, kteří pomáhají provozovat naši platformu (pod přísnými dohodami o mlčenlivosti)',
            'Pro ochranu našich práv, bezpečnosti nebo majetku',
            'V anonymizované, agregované formě pro výzkumné publikace (s vaším souhlasem)',
          ],
        },
        privacyRights: {
          title: '7. Vaše práva na soukromí a volby',
          content: 'Máte právo na:',
          rights: [
            'Přístup: Požádat o kopie vašich osobních dat a výzkumného obsahu',
            'Oprava: Aktualizovat nebo opravit nepřesné informace',
            'Vymazání: Požádat o vymazání vašeho účtu a souvisejících dat',
            'Přenositelnost: Exportovat vaše data ve strojově čitelném formátu',
            'Odhlášení: Požádat o vyloučení z trénování ML. Poznámka: To může omezit následující funkce: přesnost automatické segmentace, personalizovaná doporučení modelů, adaptivní návrhy prahu, optimalizace dávkového zpracování a budoucí vylepšení poháněná AI. Kontaktujte podporu pro konkrétní dopady na váš účet.',
            'Omezení: Omezit způsob, jakým zpracováváme vaše informace',
          ],
          contactNote:
            'Pro uplatnění těchto práv nás kontaktujte na prusek@utia.cas.cz. Odpovíme do 30 dnů.',
        },
        dataRetention: {
          title: '8. Uchovávání dat',
          content: 'Rozlišujeme mezi osobními daty a daty pro trénování ML:',
          categories: [
            'Osobní/účetní data: Všechny osobní identifikátory, informace o profilu, nastavení účtu a transakční historie budou trvale vymazány do 90 dnů od uzavření účtu.',
            'Výzkumná data: Původní obrázky a projektová data propojená s vaším účtem budou vymazána do 90 dnů od uzavření účtu.',
            'Data pro trénování ML: Data používaná pro trénování ML jsou nejprve anonymizována/pseudonymizována k odstranění všech osobních identifikátorů. Tato anonymizovaná data mohou být uchovávána neomezeně dlouho k zachování zlepšení modelu, pokud se specificky neodhlásíte z trénování ML nebo nepožádáte o úplné vymazání.',
            'Možnosti odhlášení: Můžete požádat o úplné vymazání všech dat, včetně anonymizovaných dat pro trénování ML, kontaktováním prusek@utia.cas.cz. Doba zpracování je obvykle 30 dnů.',
          ],
        },
        internationalTransfers: {
          title: '9. Mezinárodní přenosy dat',
          content:
            'Vaše data mohou být zpracovávána v jiných zemích než ve vaší vlastní. Zajišťujeme odpovídající záruky a ochranu pro mezinárodní přenosy, včetně standardních smluvních doložek a rozhodnutí o přiměřenosti.',
        },
        childrensPrivacy: {
          title: '10. Soukromí dětí',
          content:
            'Naše služba je určena pro výzkumníky a není zaměřena na děti mladší 16 let. Vědomě neshromažďujeme osobní informace od dětí mladších 16 let. Pokud takové shromažďování objevíme, informace okamžitě vymažeme.',
        },
        policyChanges: {
          title: '11. Změny těchto zásad',
          content:
            'Můžeme aktualizovat tyto Zásady ochrany osobních údajů, aby odrážely změny v našich postupech nebo právních požadavcích. O podstatných změnách vás budeme informovat prostřednictvím e-mailu nebo výrazného oznámení na naší webové stránce. Pokračující používání představuje přijetí aktualizovaných podmínek.',
        },
        contact: {
          title: '12. Kontaktní informace',
          dpo: 'Pověřenec pro ochranu osobních údajů: prusek@utia.cas.cz',
          general: 'Obecné dotazy: prusek@utia.cas.cz',
          postal: 'Poštovní adresa:',
          address: {
            line1: 'ÚTIA AV ČR',
            line2: 'Pod Vodárenskou věží 4',
            line3: '182 08 Praha 8',
            line4: 'Česká republika',
          },
        },
      },
      navigation: {
        backToHome: 'Zpět domů',
        termsOfService: 'Podmínky použití',
      },
    },
  },
  websocket: {
    reconnecting: 'Znovu se připojuji k serveru...',
    reconnected: 'Připojení k serveru obnoveno',
    connected: 'Připojeno k aktualizacím v reálném čase',
    disconnected: 'Odpojeno od aktualizací v reálném čase',
  },
  contextMenu: {
    propagateToImages: 'Propagovat do dalších obrázků…',
    propagateSelectedToImages:
      'Propagovat vybrané ({{count}}) do dalších obrázků…',
    propagateSelectedTracks: 'Propagovat vybrané mikrotubuly ({{count}})',
    confirmPropagateSelected: 'Propagovat vybrané mikrotubuly ({{count}})?',
    propagateSelectedDescription:
      'Přepíše tvar {{count}} vybraných mikrotubulů ve všech následujících snímcích videa. Tuto akci nelze vrátit.',
    propagateTrack: 'Propagovat do dalších snímků',
    removeSomaAssignment: 'Odebrat z {{soma}}',
    confirmPropagateTrack: 'Propagovat do dalších snímků?',
    propagateTrackDescription:
      'Přepíše tvar tohoto mikrotubulu ve všech následujících snímcích videa. Tuto akci nelze vrátit.',
    deleteTrack: 'Smazat celý track',
    confirmDeleteTrack: 'Smazat celý track mikrotubulu?',
    deleteTrackDescription:
      'Odstraní tento mikrotubulus ze všech {{count}} snímků videa. Tuto akci nelze vrátit.',
    deleteMicrotubule: 'Smazat mikrotubulus…',
    deleteSelected: 'Smazat vybrané mikrotubuly ({{count}})…',
    confirmDeleteSelected: 'Smazat vybrané mikrotubuly ({{count}})?',
    deleteSelectedDescription:
      'Odstraní všechny vybrané mikrotubuly ({{count}}). Tuto akci nelze vrátit.',
    confirmDeleteScopeSelected: 'Smazat vybrané mikrotubuly ({{count}})?',
    confirmDeleteScope: 'Smazat tento mikrotubulus?',
    deleteScopeDescription:
      'Tento mikrotubulus je sledován napříč celým videem. Smazat ho jen z aktuálního snímku, nebo ze všech snímků? Tuto akci nelze vrátit.',
    deleteScopeSelectedDescription:
      'Vybrané mikrotubuly jsou sledovány napříč celým videem. Smazat je jen z aktuálního snímku, nebo ze všech snímků? Tuto akci nelze vrátit.',
    deleteScopeThisFrame: 'Jen z tohoto snímku',
    deleteScopeAllFrames: 'Ze všech snímků',
    deleteScopeAllFramesCount: 'Ze všech {{count}} snímků',
    editPolygon: 'Upravit polygon',
    splitPolygon: 'Rozdělit polygon',
    deletePolygon: 'Smazat polygon',
    confirmDeletePolygon: 'Opravdu chcete smazat polygon?',
    deletePolygonDescription:
      'Tato akce je nevratná. Polygon bude trvale odstraněn ze segmentace.',
    duplicateVertex: 'Duplikovat bod',
    deleteVertex: 'Smazat bod',
    editPolyline: 'Upravit polylajn',
    deletePolyline: 'Smazat polylajn',
  },
  metrics: {
    info: 'Metriky jsou vyhodnocovány pouze pro externí polygony. Plochy interních polygonů (děr) jsou automaticky odečteny od příslušných externích polygonů.',
    area: 'Plocha',
    perimeter: 'Obvod',
    equivalentDiameter: 'Ekvivalentní průměr',
    circularity: 'Kruhovitost',
    feretMax: 'Feretův maximum',
    feretMin: 'Feretův minimální',
    compactness: 'Kompaktnost',
    convexity: 'Konvexita',
    solidity: 'Solidita',
    sphericity: 'Sféricita',
    feretAspectRatio: 'Feretův poměr stran',
    disintegrationIndex: 'Index rozpadu',
    wassersteinW1: 'Wasserstein W1',
    referenceMode: 'Referenční režim',
    totalSpheroidArea: 'Celková plocha sféroidů',
    coreArea: 'Plocha core',
    invasionArea: 'Plocha invaze',
    noPolygonsFound: 'Nebyly nalezeny žádné polygony pro analýzu',
  },
  keyboardShortcuts: {
    title: 'Klávesové zkratky',
    buttonLabel: 'Zkratky',
    viewMode: 'Režim prohlížení',
    editVertices: 'Režim úprav bodů',
    addPoints: 'Režim přidávání bodů',
    createPolygon: 'Vytvořit nový polygon',
    sliceMode: 'Režim řezání',
    deleteMode: 'Režim mazání',
    holdToAutoAdd: 'Držte pro automatické přidávání bodů',
    undo: 'Zpět',
    redo: 'Znovu',
    deleteSelected: 'Smazat vybraný polygon',
    cancelOperation: 'Zrušit aktuální operaci',
    zoomIn: 'Přiblížit',
    zoomOut: 'Oddálit',
    resetView: 'Resetovat zobrazení',
    helperText:
      'Tyto zkratky fungují v editoru segmentace pro rychlejší a pohodlnější práci.',
  },
  accessibility: {
    toggleSidebar: 'Přepnout boční panel',
    toggleMenu: 'Přepnout menu',
    selectLanguage: 'Vybrat jazyk',
    selectTheme: 'Vybrat téma',
    breadcrumb: 'drobečková navigace',
    pagination: 'stránkování',
    close: 'Zavřít',
    more: 'Více',
    goToPreviousPage: 'Jít na předchozí stránku',
    goToNextPage: 'Jít na další stránku',
    previousPage: 'Předchozí',
    nextPage: 'Další',
    morePages: 'Více stránek',
    previousSlide: 'Předchozí snímek',
    nextSlide: 'Další snímek',
    gridView: 'Mřížkové zobrazení',
    listView: 'Seznamové zobrazení',
  },
  footer: {
    appName: 'SpheroSeg',
    description:
      'Platforma pro segmentaci a analýzu mikroskopických snímků pro biomedicínské výzkumníky — sféroidy, hojení ran, spermie, mikrokapsle, mikrotubuly a neurony, s nástroji AI od snímku až po měření.',
    contact: 'Kontakt',
    institution: 'Instituce',
    institutionName: 'ÚTIA AV ČR',
    address: 'Adresa',
    addressText: 'Pod Vodárenskou věží 4, 182 08 Praha 8',
    resources: 'Zdroje',
    documentation: 'Dokumentace',
    features: 'Funkce',
    tutorials: 'Návody',
    research: 'Výzkum',
    legal: 'Právní',
    termsOfService: 'Podmínky služby',
    privacyPolicy: 'Zásady ochrany osobních údajů',
    contactUs: 'Kontaktujte nás',
    developedAt: 'Vyvinuto na',
    designBy: 'Design',
  },
  sharing: {
    processingInvitation: 'Zpracování pozvánky...',
    share: 'Sdílet',
    shared: 'Sdíleno',
    shareProject: 'Sdílet projekt',
    shareDescription: 'Sdílejte projekt "{{title}}" s kolegy a spolupracovníky',
    shareByEmail: 'Sdílet emailem',
    shareByLink: 'Sdílet odkazem',
    emailAddress: 'Emailová adresa',
    enterEmailPlaceholder: 'Zadejte emailovou adresu',
    sendInvitation: 'Odeslat pozvánku',
    sending: 'Odesílání...',
    emailSent: 'Email pozvánka byla odeslána!',
    emailRequired: 'Emailová adresa je povinná',
    emailShareFailed: 'Nepodařilo se odeslat email pozvánku',
    linkExpiry: 'Platnost odkazu',
    neverExpires: 'Nikdy nevyprší',
    hours: 'hodin',
    days: 'dní',
    generateLink: 'Vygenerovat odkaz',
    generating: 'Generování...',
    linkGenerated: 'Odkaz pro sdílení byl vytvořen!',
    linkCopied: 'Odkaz zkopírován do schránky',
    linkCopyFailed: 'Nepodařilo se zkopírovat odkaz',
    linkShareFailed: 'Nepodařilo se vygenerovat odkaz',
    emailInvitations: 'Emailové pozvánky',
    shareLinks: 'Odkazy pro sdílení',
    shareRevoked: 'Sdílení bylo zrušeno',
    revokeShareFailed: 'Nepodařilo se zrušit sdílení',
    failedToLoadShares: 'Nepodařilo se načíst seznam sdílení',
    status: {
      pending: 'Čekající',
      accepted: 'Přijato',
      revoked: 'Zrušeno',
    },
    sharedWithYou: 'Sdíleno s vámi',
    sharedBy: 'Sdílel:',
    sharedProjects: 'Sdílené projekty',
    noSharedProjects: 'Žádné projekty s vámi nejsou sdíleny',
    removeFromShared: 'Odebrat ze sdílených',
    acceptInvitation: 'Přijmout pozvánku',
    invitationAccepted: 'Pozvánka byla přijata!',
    invitationExpired: 'Tato pozvánka již expirovala',
    invitationInvalid: 'Neplatná pozvánka',
    loginToAccept: 'Pro přijetí pozvánky se přihlaste',
    accepting: 'Přijímání',
    redirectingToProject: 'Přesměrování na projekt',
    invitedEmail: 'Pozvaný email',
    pendingInvitations: 'Čekající pozvánky',
    sentOn: 'Odesláno',
    joinedViaLink: 'Připojeni přes odkaz',
    joinedViaLinkOn: 'Připojeno',
    loadingShare: 'Načítání informací o sdílení...',
    projectSharedBy: 'Projekt sdílel',
    signInRequired: 'Vyžadováno přihlášení',
    signInToAccept: 'Pro přijetí pozvánky se prosím přihlaste',
    signInButton: 'Přihlásit se',
    goToProject: 'Přejít na projekt',
    backToHome: 'Zpět domů',
    acceptFailed: 'Nepodařilo se přijmout pozvánku',
    differentEmail: 'Tato pozvánka je pro jinou emailovou adresu',
    acceptedUsers: 'Přijatí uživatelé',
    activeShareLinks: 'Aktivní odkazy pro sdílení',
    joinedOn: 'Připojeno',
    resendInvitation: 'Odeslat pozvánku znovu',
    invitationResent: 'Pozvánka byla odeslána znovu',
    resendFailed: 'Nepodařilo se odeslat pozvánku znovu',
    revokeAccess: 'Zrušit přístup',
    cancelInvitation: 'Zrušit pozvánku',
  },
  error: 'Chyba',
  segmentationEditor: {
    reloadingSegmentation: 'Obnovování segmentace...',
    loadingFrame: 'Načítání snímku...',
    segmenting: 'Segmentování...',
    waitingInQueue: 'Čekání ve frontě...',
    retryingLoad: 'Načítání se nedaří. Zkouším znovu...',
    error: {
      title: 'Chyba segmentace',
      description:
        'Při načítání segmentačních dat došlo k chybě. Může to být způsobeno problémy se sítí nebo serverem.',
      errorDetails: 'Podrobnosti chyby',
      tryAgain: 'Zkusit znovu',
      unsavedChanges: 'Neuložené změny',
      imageLoadFailed:
        'Obrázek se nepodařilo načíst. Obnovte stránku a zkuste to znovu.',
    },
    export: {
      exportAllMetrics: 'Exportovat všechny metriky jako XLSX',
      exportUnavailable: 'Export není k dispozici',
      loading: 'Načítání...',
    },
  },
  filopodiaTracks: {
    title: 'Tracky',
    resetHint: 'Obnovit výchozí zobrazení tracků',
    trails: 'Stopy',
    tail: 'Snímků zpět',
    head: 'Snímků dopředu',
    width: 'Šířka stopy',
    hideEnded: 'Skrýt stopy ukončených tracků',
    anchor: 'Sledovat',
    anchorTip: 'Špičku',
    anchorMiddle: 'Střed',
    numbers: 'Čísla tracků',
    fill: 'Výplň obrysu',
    colorBy: 'Barvit podle',
    colorTrack: 'Tracku',
    colorLength: 'Délky',
    colorDuration: 'Trvání',
    frames: '{{count}} sn.',
    minFrames: 'Nejkratší track (snímky)',
    onlySelected: 'Jen vybraný track',
    loadFailed: 'Tracky se nepodařilo načíst.',
    refreshFailed:
      'Tracky se nepodařilo znovu načíst. Zobrazuje se jejich poslední známý stav.',
    empty:
      'Zatím žádné tracky. Objeví se, až budou segmentované všechny snímky a doběhne trackování videa.',
    sort: 'Řadit podle',
    sortNumber: 'Čísla',
    sortStart: 'Prvního snímku',
    sortDuration: 'Trvání',
    sortLength: 'Průměrné délky',
    rowHint:
      '{{id}}, snímky {{from}}–{{to}}. Kliknutím ho vyberete, kliknutím do časové osy přejdete na daný snímek.',
    untracked: 'Obrysů bez tracku v tomto videu: {{count}}.',
    selected: 'Track {{number}}',
    goFirst: 'Přejít na jeho první snímek',
    goLast: 'Přejít na jeho poslední snímek',
    deselect: 'Zrušit výběr',
    detailFrames: 'Snímky',
    detailMissing: 'Chybějící snímky',
    detailLength: 'Průměrná délka (min–max)',
    detailNow: 'Délka na tomto snímku',
    estimate:
      'Délky jsou odhad z uložených obrysů pro prohlížení. Pro měření použijte export.',
  },
  microtubule: {
    instancePanel: 'Instance mikrotubulů',
    instance: 'Mikrotubulus',
    hideInstance: 'Skrýt mikrotubulus',
    showInstance: 'Zobrazit mikrotubulus',
    renameInstance: 'Přejmenovat mikrotubulus',
    hideAll: 'Skrýt vše',
    showAll: 'Zobrazit vše',
    type: {
      set: 'Nastavit typ',
      setForSelected: 'Nastavit typ pro vybrané ({{count}})',
      none: 'Žádný',
      newLabel: 'Nový label…',
      renameLabel: 'Přejmenovat label',
      deleteLabel: 'Smazat label',
      manageLabels: 'Typové labely',
      labelName: 'Název',
      labelNamePlaceholder: 'např. alfa-tubulin',
      labelColor: 'Barva',
      labelDialogDescription: 'Pojmenujte typ tubulinu a vyberte barvu.',
      updated: 'Typ mikrotubulu upraven',
      updateFailed: 'Nepodařilo se upravit typ mikrotubulu',
      createFailed: 'Nepodařilo se vytvořit label',
      renameFailed: 'Nepodařilo se přejmenovat label',
      deleteFailed: 'Nepodařilo se smazat label',
      loadFailed: 'Nepodařilo se načíst typové labely',
      duplicateName: 'Label s tímto názvem už existuje',
    },
    color: {
      label: 'Barva:',
      byInstance: 'Instance',
      byLabel: 'Label',
    },
  },
  sperm: {
    instancePanel: 'Instance spermií',
    instance: 'Spermie',
    newInstance: 'Nová instance',
    unassigned: 'Nepřiřazeno',
    unclassified: 'Neklasifikováno',
    part: {
      head: 'Hlava',
      midpiece: 'Střední část',
      tail: 'Bičík',
    },
    setAsHead: 'Nastavit jako hlavu',
    setAsMidpiece: 'Nastavit jako střední část',
    setAsTail: 'Nastavit jako bičík',
    assignTo: 'Přiřadit k',
    export: {
      description:
        'Exportovat měření morfologie spermií (délky hlavy, středního dílu a bičíku) do Excelu.',
      calibration: 'Kalibrační faktor',
      instances: 'instancí',
      polylines: 'polylajn',
      button: 'Exportovat metriky spermií',
      failed: 'Export metrik spermií selhal',
    },
  },
  feedback: {
    buttonTitle: 'Odeslat zpětnou vazbu',
    buttonLabel: 'Nahlásit chybu nebo nápad',
    buttonAriaLabel: 'Otevřít formulář zpětné vazby',
    title: 'Odeslat zpětnou vazbu',
    subtitle:
      'Našli jste chybu nebo máte nápad? Napište nám — každý report čteme.',
    typeBug: 'Hlášení chyby',
    typeFeature: 'Návrh funkce',
    titleLabel: 'Název',
    titlePlaceholder: 'Krátké shrnutí',
    bodyLabel: 'Detaily',
    bodyPlaceholder:
      'Kroky k reprodukci, co jste očekávali, případně screenshoty...',
    submit: 'Odeslat',
    submittedSuccess: 'Díky! Vaše zpětná vazba byla odeslána.',
    submitFailed: 'Zpětnou vazbu se nepodařilo odeslat',
    submittedNoEmail:
      'Díky! Vaše zpětná vazba byla zaznamenána (e-mailová notifikace čeká ve frontě).',
    attachmentStoreFailed:
      'Hlášení bylo odesláno, ale přiložený soubor se nepodařilo uložit — zkuste ho prosím přiložit znovu.',
    attachmentPrompt:
      'Sem přetáhněte soubor nebo klikněte pro výběr — snímek obrazovky nebo video/ND2, kterého se hlášení týká (až 50 GB)',
    attachmentTooLarge: 'Soubor je příliš velký — limit je 50 GB',
    attachmentInvalidType:
      'Nepodporovaný typ souboru (jen obrázek, video nebo ND2)',
    removeAttachment: 'Odebrat přílohu',
    uploading: 'Nahrávání…',
  },
  editor: {
    channelSwitcher: {
      title: 'Kanály',
      detectionSource: 'Zdroj segmentace',
    },
    kymograph: {
      title: 'Kymograf',
      sourceChannel: 'Zdrojový kanál',
      computing: 'Počítám kymograf…',
      downloadPng: 'PNG',
      showKymograph: 'Zobrazit kymograf',
      axisTime: 'Čas (snímky)',
      axisAlong: 'Podél mikrotubule (px) →',
      zoomIn: 'Přiblížit',
      zoomOut: 'Oddálit',
      fit: 'Přizpůsobit',
      empty: 'Kymograf nelze spočítat.',
      velocityComputing: 'Analyzuji rychlosti…',
      widthLabel: 'Šířka intenzity',
      widthHint:
        'Šířka (px) pásu vzorkovaného kolem každé trajektorie pro signál vs. intenzitu pozadí.',
      minIntensityLabel: 'Min. intenzita',
      minIntensityHint:
        'Skrýt trajektorie slabší než tolik syrových jednotek intenzity nad vlastním lokálním pozadím. Absolutní — nezávislé na tom, jak je kymograf škálovaný pro zobrazení — ale nepřenosné mezi kanály. Prázdné nebo 0 zobrazí vše.',
      lineWidthLabel: 'Šířka linie',
      lineWidthHint:
        'Šířka (px) linie vzorkované podél mikrotubulu, měřená napříč. Hodnota 1 vzorkuje jediný pixel.',
      lineReduceLabel: 'Napříč šířkou',
      lineReduceHint:
        'Jak se pixely napříč šířkou linie sloučí do jedné hodnoty. Průměr odpovídá ImageJ; maximum je jasnější, ale zkreslené jednotlivými horkými pixely.',
      lineReduceMean: 'Průměr',
      lineReduceMax: 'Maximum',
      colVelocity: 'Čistá rychlost',
      colRunLength: 'Délka běhu (µm)',
      colRunTime: 'Čas běhu (s)',
      colIntensity: 'Intenzita (signál−pozadí)',
      colEdge: 'Kraj',
      colBright: 'Jas',
      brightHint:
        'Odlehlá intenzita — pravděpodobně shluk více motorů, ne jeden motor.',
      colSnr: 'SNR',
      edge: {
        left: 'Dosahuje levého konce (pokračuje za mikrotubuli)',
        right: 'Dosahuje pravého konce (pokračuje za mikrotubuli)',
        both: 'Dosahuje obou konců',
        none: 'Zůstává v rámci mikrotubule',
      },
      timeEdge: {
        first: 'Dosahuje prvního snímku (mohla začít už před záznamem)',
        last: 'Dosahuje posledního snímku (může pokračovat i po konci záznamu)',
        both: 'Dosahuje prvního i posledního snímku',
        none: 'Začíná i končí během záznamu',
      },
      noBlobs: 'Nedetekovány žádné pohyblivé částice',
      velocityFailed: 'Detekce rychlosti selhala.',
      filteredHidden:
        'Skryto {{count}} neprocesivních trajektorií pod 0.01 µm/s.',
      dimHidden:
        'Skrytých trajektorií pod prahem {{threshold}} jednotek nad pozadím: {{count}}.',
      unmeasuredKept:
        'Trajektorií, které se nepodařilo změřit: {{count}} — práh intenzity se na ně neuplatnil.',
      downloadTracks: 'CSV rychlostí',
      uncalibrated:
        'Bez kalibrace velikosti pixelu / intervalu snímků — rychlosti v px/snímek.',
    },
    channels: {
      toggleVisibility: 'Přepnout viditelnost kanálu',
      editColor: 'Upravit barvu',
      opacity: 'Průhlednost kanálu',
      renameHint: 'Dvojklikem přejmenovat',
      renameFailed: 'Přejmenování selhalo',
      renameTooLong: 'Příliš dlouhé jméno (max 128 znaků)',
      colorDialog: {
        title: 'Barva kanálu:',
        description:
          'Vyberte, jak tento kanál obarví složený overlay. Bílá ponechá podkladovou škálu šedi beze změny.',
        customLabel: 'Vlastní',
      },
    },
    windowLevel: {
      title: 'Zobrazení',
      channel: 'Kanál',
      min: 'Min',
      max: 'Max',
      brightness: 'Jas',
      contrast: 'Kontrast',
      reset: 'Resetovat',
      histogram: 'Histogram',
      auto: 'Auto',
      autoHint:
        'Nastaví Min a Max podle tohoto snímku, jako Auto v ImageJ. Další stisk saturuje víc.',
      smooth: 'Vyhlazovat obraz',
      smoothHint:
        'Při přiblížení prolíná sousední pixely. Po vypnutí je každý pixel snímku ostrý čtverec.',
    },
    frameNavigation: {
      frame: 'Snímek',
      play: 'Přehrát',
      pause: 'Pauza',
      buffering: 'Načítání…',
    },
  },

  folders: {
    folder: 'Složka',
    home: 'Domů',
    newFolder: 'Nová složka',
    createFolder: 'Vytvořit složku',
    create: 'Vytvořit',
    folderName: 'Název složky',
    folderNamePlaceholder: 'např. Experiment A',
    rename: 'Přejmenovat',
    renameFolder: 'Přejmenovat složku',
    deleteFolder: 'Smazat složku',
    deleteFolderConfirm:
      'Smazat složku „{{name}}"? Tato akce trvale smaže {{projects}} projektů a {{subfolders}} podsložek. {{shared}} sdílených projektů se vrátí do rootu.',
    moveTo: 'Přesunout do…',
    moveToRoot: 'Root (bez složky)',
    openFolder: 'Otevřít složku {{name}}',
    empty: 'Prázdná složka',
    created: 'Složka vytvořena',
    renamed: 'Složka přejmenována',
    deleted: 'Složka smazána',
    moved: 'Úspěšně přesunuto',
    moveSkipped: 'Přesun přeskočen — žádný přístup k projektu',
    movePartial:
      'Přesunuto {{moved}} projektů; {{skipped}} přeskočeno (bez přístupu)',
    moveAllSkipped: '{{count}} projektů přeskočeno — bez přístupu',
    deletePartial:
      'Smazáno {{deleted}} projektů; {{failed}} selhalo. Složka zůstala; zkuste znovu.',
    duplicateName: 'Složka se stejným názvem zde už existuje',
    cannotMoveIntoSelf: 'Složku nelze přesunout do sebe nebo do své podsložky',
  },
  automatedEssays: {
    rerun: 'Spustit znovu',
    rerunHint:
      'Spustí tuto složku znovu ze souborů, které už jsou na serveru — není potřeba nic nahrávat. Nahrané soubory zůstávají 30 dní po běhu a také tak dlouho, dokud není změřený některý nahraný kanál nebo některá jamka, nebo některý kanál nemá roli.',
    rerunStarted: 'Běh byl znovu zařazen do fronty.',
    rerunFailed: 'Běh se nepodařilo spustit znovu.',
    rerunNotMeasurable:
      'Tuto složku nelze změřit, a tak se nic nespustilo; důvod je uvedený na její kartě.',
    rerunUnavailable:
      'Analytická služba teď složku nedokázala načíst, takže se nic nespustilo a běh zůstal beze změny. Zkuste to později.',
    rerunInputGone:
      'Nahrané soubory už nejsou uložené, takže tuto složku nelze spustit znovu. Pro změření ji nahrajte znovu.',
    rerunConfirm:
      'Spustit tuto složku znovu? Použijí se soubory, které už jsou na serveru.',
    rerunConfirmReplace:
      'Spustit tuto složku znovu? Stávající výsledek bude nahrazen — pokud si ho chcete nechat, nejdřív si ho stáhněte.',
    navLabel: 'Automatické eseje',
    title: 'Automatické eseje',
    subtitle:
      'Nahrajte složku se záznamy jamek ve formátu .nd2 pro měření délky a intenzity mikrotubulů v každé jamce.',
    dragFolder: 'Přetáhněte sem složku se soubory .nd2',
    dropHere: 'Pusťte složku pro přidání',
    selectFolder: 'Vybrat složku',
    onlyNd2: 'Zpracovávají se pouze záznamy jamek .nd2.',
    filesSelected: 'Vybráno {{count}} souborů .nd2',
    clear: 'Vymazat',
    uploadAndProcess: 'Nahrát a zpracovat',
    flatField: 'Opravit nerovnoměrné osvětlení (flat field)',
    flatFieldHint:
      'Ze snímků roztoku daného kanálu změří, jak silně je osvětlené každé místo zorného pole, a intenzity po odečtení pozadí tímto profilem vydělí. Mikrotubulus v rohu pak má stejnou hodnotu jako ve středu. Surové sloupce intenzit zůstávají beze změny; kanál bez snímků roztoku se neopravuje.',
    uploading: 'Nahrávání… {{percent}} %',
    jobStarted: 'Nahrávání dokončeno — zpracování zahájeno',
    uploadFailed: 'Nahrávání selhalo',
    downloadFailed: 'Stahování se nepodařilo spustit',
    yourRuns: 'Vaše úlohy',
    noRuns: 'Zatím žádné úlohy. Začněte nahráním složky.',
    fileCount: '{{count}} souborů',
    mtCount: '{{count}} mikrotubulů',
    deviceDegraded: 'CPU (GPU nedostupné)',
    deviceDegradedHint:
      'Tento běh měl použít GPU, ale nepodařilo se k němu přistoupit, takže běžel na CPU a trval výrazně déle. Nahlaste to prosím.',
    deviceBusy: 'CPU (GPU zaneprázdněné)',
    deviceBusyHint:
      'Společné GPU bylo po celou dobu čekání obsazené, takže běh proběhl na CPU a trval déle. Nic není rozbité, není třeba to hlásit.',
    download: 'Stáhnout',
    delete: 'Smazat',
    deleteConfirm: 'Smazat tento běh i jeho nahraná data? Nejde to vrátit.',
    deleteConfirmKept:
      'Běh nezměřil některý nahraný kanál nebo jamku a tato data jsou jejich jediná kopie.',
    deleteConfirmZip:
      'Smaže se i archiv s výsledky; pokud ho chcete zachovat, nejdřív si ho stáhněte.',
    deleteFailed: 'Úlohu se nepodařilo smazat',
    noNd2Found: 'V dané složce nebyly nalezeny žádné záznamy .nd2',
    someIgnored:
      'Použije se {{kept}} z {{total}} souborů (zpracují se jen .nd2)',
    tooManyFiles:
      'Vybráno {{count}} souborů, ale najednou lze nahrát nejvýše {{max}}. Nahrajte složku po částech.',
    answerChannels: 'Odpovědět',
    awaitingChannels:
      'Složka potřebuje odpovědi na otázky ke svým kanálům, než se dá změřit. Dokud neodpovíte, nic se nespustí.',
    stoppedForChannels:
      'Běh se zastavil, protože složka potřebuje odpovědi na otázky ke svým kanálům. Po odpovědi se spustí; nahrané soubory jsou stále uložené.',
    channelsAsked:
      'Nahrávání dokončeno — odpovězte na otázky ke kanálům složky a běh se spustí.',
    notMeasurable:
      'Nahrávání dokončeno, ale tuto složku nejde změřit; proč, uvádí její karta.',
    channelsPending:
      'Nahráno — server zatím nedokázal přečíst kanály složky. Zkouší to dál a pak běh spustí sám, nebo se vás zeptá na kartě úlohy.',
    awaitingChannelsPending:
      'Čeká se, až server přečte kanály složky. Běh se pak spustí sám, nebo se vás zeptá tady.',
    channelsChanged:
      'Otázky k této složce se od jejího posledního běhu změnily (analýza byla aktualizována). Odpovězte na nové otázky a složka poběží znovu; dokud neodpovíte, nic se nespustí.',
    rerunChannelsAsked:
      'Nic se nespustilo: složka se teď ptá na své kanály. Odpovězte a poběží znovu.',
    notice: {
      unmeasured:
        'Kanál {{channel}} je nahraný, ale neměřil se. Surová data zůstanou, dokud běh nesmažete.',
      noSolution:
        'Ke kanálu {{channel}} není signál v roztoku, sloupec je prázdný, takže jeho intenzity nejde opravit na nerovnoměrné osvětlení.',
      focusUncalibrated:
        '{{channel}}: kontrola ostrosti není pro tento kanál kalibrovaná, jen skóre.',
      saturated: '{{channel}}: {{p}} % pixelů pod mikrotubuly je přesvícených.',
      noMicrotubules: 'Jamky bez mikrotubulů ({{count}}): {{wells}}.',
      layoutRefused:
        'Kanály bez role ({{count}}): {{channels}}. Než se složka dá změřit, musí roli dostat. Nic se neměřilo, surová data zůstávají.',
      mainChannel:
        'results.csv obsahuje {{channel}} ({{rule}}). Každý další měřený kanál má vlastní tabulku.',
      wellsNotMeasured:
        'Neměřeno, {{reason}}: {{wells}}. Surová data zůstanou, dokud běh nesmažete.',
      flatField:
        '{{channel}}: intenzity jsou opravené na nerovnoměrné osvětlení podle {{solution}} (počet snímků: {{count}}, rohy mají {{corner}} % jasu středu, profil {{profile}}).',
      flatNotApplied:
        '{{channel}}: intenzity nejsou opravené na nerovnoměrné osvětlení, {{reason}}.',
      wellsSkipped:
        'Jamky vynechané podle vaší odpovědi ({{count}}): {{wells}}.',
      answerNoLongerApplies:
        'Dřívější odpověď se nepoužila, protože se na ni složka už neptá: {{reason}}.',
    },
    noticeRule: {
      lowestWavelength: 'nejnižší vlnová délka, bez dotazu',
      answer: 'vaše volba',
      memory: 'zapamatováno z dřívější složky',
      onlyMeasurable: 'jediný měřený kanál, který měřené jamky mají',
    },
    wellReason: {
      recordedTwice: 'nahráno dvakrát a nikdo nevybral, který záznam platí',
      missingPart: 'chybí {{channels}}, které ostatní jamky mají',
      filesDoNotFit:
        'soubory nejdou složit do jednoho záznamu nebo mají jiné pozice či jinou velikost snímku',
      untimed:
        'nahráno vícekrát a soubory nejdou spárovat podle času pořízení (použitelný čas chybí v {{files}})',
      framesDiffer: 'měřené kanály mají různý počet snímků',
      unreadable: 'soubor nejde přečíst, nebo soubory neukazují stejná místa',
      segmentationFailed: 'segmentace selhala na všech pozicích',
      other: 'z jiného důvodu',
    },
    flatReason: {
      noSolution: 'chybí kanál roztoku',
      weakSolution:
        'snímky roztoku jsou na spolehlivý profil příliš tmavé: malá chyba offsetu kamery by ho zkreslila',
      badFit: 'ze snímků roztoku nevyšel použitelný profil osvětlení',
      notSmooth: 'snímky roztoku nejsou hladké (bublina, okraj nebo nečistota)',
      saturated: 'snímky roztoku jsou saturované (přeexponované)',
      offsetMismatch: 'snímky roztoku byly pořízeny s jiným nastavením kamery',
      otherLine:
        'kanál roztoku, který k němu byl zvolen, nenese v názvu stejnou laserovou linku',
      other: 'snímky roztoku nešlo použít',
    },
    answerReason: {
      roleByRule:
        'role kanálu {{target}}, odpověď „{{answer}}“; roli teď určují pravidla',
      oneMainChannel:
        'hlavní kanál, odpověď „{{answer}}“; jediný měřený kanál, který měřené jamky mají, je teď {{main}}',
      partnerByRule:
        'kanál roztoku ke kanálu {{target}}, odpověď „{{answer}}“; pravidla k němu teď přiřazují {{solution}}',
      noPartner:
        'kanál roztoku ke kanálu {{target}}, odpověď „{{answer}}“; podle pravidel teď žádný nemá',
      notMeasured:
        'kanál roztoku ke kanálu {{target}}, odpověď „{{answer}}“; {{target}} se už neměří',
      wellComplete:
        'jamka {{target}}, odpověď „{{answer}}“; už jí nechybí žádný kanál, který běh čte, takže se nevynechává',
      wellRefused:
        'jamka {{target}}, odpověď „{{answer}}“; jamku nelze změřit (viz řádek o neměřených jamkách)',
      notAsked: '{{question}} {{target}}, odpověď „{{answer}}“',
    },
    channels: {
      title: 'Kanály složky {{name}}',
      titleUnnamed: 'Kanály nahrané složky',
      intro:
        'Odpovězte na otázky ke kanálům složky. Běh se spustí, jakmile nezbude nic k zodpovězení; do té doby se nic neměří.',
      nextRound:
        'Vaše odpovědi vyřešily předchozí otázky; tyto z nich vyplývají.',
      loading: 'Čte se složka…',
      colChannel: 'Kanál',
      colRole: 'Role',
      roleOpen: 'čeká na odpověď',
      role: {
        trace: 'trasování (hledají se na něm mikrotubuly)',
        measure: 'měření (intenzita pod mikrotubuly)',
        solution: 'roztok (signál v roztoku)',
        skip: 'vynechat (nepoužije se)',
      },
      by: {
        rule: 'podle názvu',
        user: 'vaše odpověď',
        memory: 'zapamatováno',
        default: 'výchozí',
      },
      reason: {
        unknown: 'z názvu není poznat, co to je',
        two_roles: 'název uvádí víc než jednu roli',
        conflict_config: 'název a optická konfigurace si odporují',
        conflict_light: 'název a světelná cesta si odporují',
        conflict_wavelength: 'název a excitační vlnová délka si odporují',
        two_trace: 'na trasovací kanál vypadá víc než jeden kanál',
        no_trace: 'žádný kanál nebyl rozpoznán jako trasovací',
        twice_in_file:
          'je v jednom souboru nahraný dvakrát, takže ho lze jen vynechat',
        only_refused_wells:
          'mají ho jen jamky, jejichž soubory nejdou přečíst nebo složit do jednoho záznamu, takže ho žádná měřená jamka nemá a lze ho jen vynechat',
        other: 'jeho role není jasná',
      },
      q1: 'Co je {{name}}?',
      q2: 'Který kanál patří do results.csv? Každý další měřený kanál dostane vlastní tabulku.',
      q3: 'Který kanál roztoku patří ke kanálu {{channel}}?',
      q3None: 'žádný (sloupec roztoku zůstane prázdný)',
      q5: 'Jamka {{well}} je nahraná víckrát. Který záznam platí?',
      q5Recording: 'záznam {{n}}',
      q5Both: 'oba',
      q5Detail: '{{time}} · pozice: {{positions}} · {{files}}',
      timeUnknown: 'čas nezaznamenán',
      q6: 'Jamce {{well}} chybí {{channels}}.',
      q6Measure: 'změřit, co má',
      q6Skip: 'jamku neměřit',
      q6TraceMissing:
        'Jamka nemá kanál, na kterém se hledají mikrotubuly, takže ji lze jen vynechat.',
      q6MainMissing:
        'Jamka nemá {{channel}}, hlavní kanál (ten v results.csv), takže ji lze jen vynechat.',
      allWells: 'Všech {{count}} jamek:',
      suggested: {
        lowestWavelength: 'návrh: nejnižší vlnová délka',
        noSolution: 'návrh: bez kanálu roztoku',
        other: 'návrh',
      },
      submit: 'Odeslat odpovědi',
      later: 'Odpovědět později',
      started: 'Odpovědi uloženy — běh se spustil.',
      invalid: 'Tyto odpovědi ke složce nesedí:',
      failed: 'Odpovědi se nepodařilo uložit. Zkuste to znovu.',
      unavailable:
        'Složku teď nejde přečíst. Zkuste to později; úloha dál čeká.',
      inputGone:
        'Nahrané soubory už nejsou uložené, takže na otázky nejde odpovědět.',
      changed:
        'Úloha se mezitím změnila. Zavřete toto okno a otevřete ho znovu.',
      questionsChanged:
        'Otázky k této složce se od chvíle, kdy byly položeny, změnily (analýza byla aktualizována). Odpovězte prosím na nové:',
      nothingToAsk:
        'Běh se zastavil kvůli otázkám ke kanálům, ale složka po novém načtení žádné neklade. Spusťte ho znovu: běh složku načte nanovo.',
      answersIgnored:
        'Analytická služba převzala běh bez vašich odpovědí (je starší než otázky ke kanálům), proto je úloha označená jako neúspěšná. Spusťte ji znovu, až bude služba aktualizovaná.',
      startedNoQuestions:
        'Server přečetl kanály složky: není potřeba nic odpovídat a běh se spustil.',
    },
    error: {
      emptyOutput:
        'Běh skončil, aniž by v results.csv bylo cokoli změřeno, takže se nic nezabalilo. Spusťte ho znovu — nahrané soubory jsou stále uložené.',
      channelsExpired:
        'Na otázky ke kanálům této složky nikdo neodpověděl dřív, než vypršely její nahrané soubory, a ty byly smazány. Chcete-li ji změřit, nahrajte složku znovu.',
      channelsUnread:
        'Server nedokázal 6 hodin přečíst kanály této složky, takže se nic nespustilo. Zkuste to znovu tlačítkem Spustit znovu; nahrané soubory jsou stále uložené.',
      answersIgnored:
        'Analytická služba převzala tento běh bez vašich odpovědí ke kanálům (je starší než otázky), takže se jeho výsledek nepoužije. Spusťte ho znovu, až bude služba aktualizovaná.',
    },
    status: {
      queued: 'Ve frontě',
      running: 'Zpracovává se',
      completed: 'Dokončeno',
      failed: 'Selhalo',
      awaiting_channels: 'Čeká na odpovědi',
      readingChannels: 'Čte kanály',
    },
  },
  kymographEditor: {
    openFromVideoEditor: 'Kymografy',
    viewer: {
      panHint:
        'Kolečkem přiblížíte · posunete tažením prázdného místa (nástroj Vybrat) nebo prostředním tlačítkem',
    },
    source: {
      auto: 'Automaticky',
      edited: 'Upraveno',
      manual: 'Ručně',
    },
    overlay: {
      trajectoryTitle: 'Trajektorie {{n}} ({{source}})',
      changedFrame: 'Mikrotubulus se na tomto snímku změnil',
      extendFromEnd: 'Kliknutím trajektorii od tohoto konce prodloužíte',
    },
    metrics: {
      title: 'Metriky',
      colSource: 'Zdroj',
      pending: 'Aktualizuji…',
      unmeasured: 'Nezměřeno: na současných snímcích leží méně než 2 body.',
      empty: 'Na tomto kymografu nejsou žádné trajektorie.',
    },
    trackList: {
      empty:
        'Toto video nemá žádné sledované mikrotubuly. Nesledovaný zobrazíte příkazem „Zobrazit kymograf“ na polylajnu ve video editoru.',
      edited: 'Upraveno',
      needsReview: 'Ke kontrole',
      frames: 'Snímky {{first}}–{{last}}',
      untracked: 'Nesledovaný polylajn · snímek {{frame}}',
      untrackedNoFrame: 'Nesledovaný polylajn',
      orphansTitle: 'Osiřelé úpravy',
      orphansHint:
        'Tyto uložené trajektorie ztratily svůj mikrotubulus, když bylo video znovu sledováno. Připojte je k otevřenému mikrotubulu, nebo je smažte. Neexportují se.',
      orphanSummary:
        '{{channel}} · trajektorie: {{count}} · od snímku {{frame}}',
      orphanSummaryFrameDeleted:
        '{{channel}} · trajektorie: {{count}} · od smazaného snímku',
      attachHere: 'Připojit k {{label}}',
      attachBlocked:
        '{{label}} už má uložené trajektorie na kanálu {{channel}}',
      attachDirty: 'Nejdřív své změny uložte, nebo je vraťte zpět',
      attachPending:
        'Video se stále segmentuje nebo sleduje. Tyto trajektorie se ke svému mikrotubulu mohou vrátit samy. Připojit je půjde, až to skončí; pak tuto stránku znovu načtěte.',
      delete: 'Smazat',
      confirmDeleteTitle: 'Smazat tyto osiřelé trajektorie?',
      confirmDeleteBody:
        'Budou odstraněny pro všechny v tomto projektu. Tuto akci nelze vrátit.',
    },
    unsaved: {
      title: 'Uložit změny trajektorií?',
      description:
        'Trajektorie na tomto kymografu mají neuložené změny. Pokud budete pokračovat bez uložení, přijdete o ně.',
      saveAndContinue: 'Uložit a pokračovat',
      discard: 'Zahodit změny',
    },
    conflict: {
      title: 'Tyto trajektorie změnil někdo jiný',
      body: 'Jiný uživatel uložil tento kymograf poté, co jste ho otevřeli. Znovu načtěte stránku, abyste viděli jeho verzi; vaše neuložené změny zde budou zahozeny.',
      geometryTitle: 'Mikrotubulus se ve videu změnil',
      geometryBody:
        'Mikrotubulus se ve videu změnil poté, co byl tento kymograf načten. Znovu načtěte aktuální kymograf; vaše neuložené změny zde budou zahozeny.',
      keepEditing: 'Pokračovat v úpravách',
      reload: 'Znovu načíst',
      leftBehind:
        'Poslední změnu trajektorií, kterou jste provedli před opuštěním toho kymografu, se nepodařilo uložit.',
      existsTitle: 'Tento mikrotubulus už má uložené trajektorie',
      existsBody:
        'Připojte osiřelé trajektorie k mikrotubulu, který na tomto kanálu žádné nemá, nebo nejprve jednu ze sad smažte.',
      orphanTitle: 'Tyto osiřelé trajektorie se změnily',
      orphanBody:
        'Někdo je po načtení tohoto seznamu změnil nebo smazal, nebo se vrátily ke svému mikrotubulu. Načtěte seznam znovu, abyste je viděli v aktuální podobě; kymograf otevřený zde si své změny ponechá.',
      orphanHoldsTrack:
        'Dřívější úpravy tohoto mikrotubulu na tomto kanálu jsou v seznamu Osiřelé úpravy. Připojte je sem (nejdřív vraťte své změny zpět), nebo je smažte, a zkuste to znovu. Vaše neuložené změny zůstávají.',
      orphanedMeanwhile:
        'Nepřijato: těmto trajektoriím už ve videu neodpovídá žádný mikrotubulus, proto byly přesunuty do seznamu Osiřelé úpravy. Tam je připojte k mikrotubulu, nebo je smažte.',
    },
    shortcuts: {
      categories: {
        tools: 'Nástroje',
        edit: 'Úpravy',
        view: 'Zobrazení',
        navigation: 'Navigace',
      },
      select: 'Vybrat trajektorie a vrcholy',
      draw: 'Nakreslit trajektorii: kliknutím přidáte body, dvojklikem nebo Enterem ji dokončíte. Začnete-li na konci vybrané trajektorie, prodloužíte ji',
      split:
        'Rozdělit: klikněte na trajektorii a pak na dva body úsečky přes ni',
      merge: 'Sloučit: klikněte na bod jedné trajektorie, potom na jinou',
      deleteTrajectory: 'Smazat vybranou trajektorii',
      deleteVertex: 'Smazat vrchol',
      insertVertex: 'Vložit vrchol do vybrané trajektorie',
      undo: 'Zpět',
      redo: 'Znovu',
      save: 'Uložit',
      prevTrack: 'Předchozí mikrotubulus',
      nextTrack: 'Další mikrotubulus',
      finishDraft: 'Dokončit kreslenou trajektorii nebo prodloužení',
      cancel: 'Zrušit kreslení nebo slučování',
      rightClickVertex: 'Pravé kliknutí na vrchol',
      shiftClickSegment: 'Shift+kliknutí na úsek',
      deleteTool: 'Nástroj Smazat: kliknutím na trajektorii ji smažete',
      cycleTools: 'Další nástroj',
      cycleToolsBack: 'Předchozí nástroj',
      zoomIn: 'Přiblížit',
      zoomOut: 'Oddálit',
      fit: 'Přizpůsobit',
      toggleTrajectories: 'Zobrazit nebo skrýt trajektorie',
      help: 'Zobrazit klávesové zkratky',
      footerNote:
        'Tyto zkratky fungují v editoru kymografu, pokud zrovna nepíšete do pole ani nevybíráte z otevřeného seznamu.',
    },
    rail: {
      select: 'Výběr',
      draw: 'Kreslit trajektorii',
      split: 'Rozdělit',
      merge: 'Spojit',
      delete: 'Smazat trajektorii',
    },
    sidebar: {
      trajectories: 'Trajektorie',
    },
    trajectories: {
      hide: 'Skrýt trajektorie',
      show: 'Zobrazit trajektorie',
      hiddenNote:
        'Trajektorie jsou skryté. Zobrazíte je klávesou {{key}} nebo ikonou oka; zobrazí se i při výběru nástroje. Do té doby nefungují Delete, Zpět ani Znovu.',
      historyHidden: 'Zpět a Znovu fungují, až trajektorie zobrazíte',
    },
    display: {
      autoHint:
        'Nastaví Min a Max podle tohoto kymografu, jako Auto v ImageJ. Další stisk saturuje víc.',
      windowUnavailable:
        'Min a Max potřebují surové intenzity kymografu, které tento server zatím neposílá. Jas a Kontrast fungují dál.',
      windowFailed:
        'Surové intenzity tohoto kymografu se nepodařilo načíst, Min a Max proto nejsou k dispozici. Jas a Kontrast fungují dál.',
    },
    modeInstructions: {
      select: {
        select:
          'Kliknutím trajektorii vyberete; tažením jejích bodů je posunete',
        vertices:
          'Shift+kliknutím na vybranou trajektorii přidáte bod; pravým kliknutím bod smažete',
      },
      draw: {
        start: 'Kliknutím umístíte první bod',
        extend:
          'Nebo klikněte na konec vybrané trajektorie a prodlužte ji odtud',
        next: 'Kliknutím přidáváte body',
        finish: 'Dvojklik nebo Enter kreslení dokončí; Esc ho zruší',
      },
      split: {
        select: '1. Klikněte na trajektorii a vyberte ji',
        first: '2. Klikněte, kde úsečka řezu začíná',
        second:
          '3. Klikněte, kde končí: trajektorie se rozdělí tam, kde ji úsečka protne',
        cancel: 'Esc vrací o krok zpět',
      },
      merge: {
        first: '1. Klikněte na bod jedné trajektorie',
        second:
          '2. Klikněte na bod druhé: dřívější zůstane do svého bodu, pozdější od svého bodu',
        cancel: 'Esc zruší',
      },
      delete: {
        click: 'Kliknutím na trajektorii ji smažete',
        undo: 'Ctrl+Z ji vrátí',
      },
    },
    statusBar: {
      trajectories: 'Trajektorie:',
      points: 'Body:',
      selected: 'Vybraná:',
      hidden: 'Trajektorie skryté',
    },
    header: {
      backToProject: 'Zpět na projekt',
      videoEditor: 'Video editor',
      previousTrack: 'Předchozí mikrotubulus',
      nextTrack: 'Další mikrotubulus',
      previous: 'Předchozí',
      next: 'Další',
      position: 'Mikrotubulus {{current}} z {{total}}',
      goToTrack: 'Přejít na mikrotubulus (1–{{total}})',
      saved: 'Uloženo',
      unsaved: 'Neuložené změny',
      saving: 'Ukládám…',
      readOnly: 'Jen pro čtení: nesledovaný polylajn',
      save: 'Uložit',
      undo: 'Zpět',
      redo: 'Znovu',
      revert: 'Vrátit na automatické',
      revertTitle: 'Vrátit na automatickou detekci?',
      revertBody:
        'Tím se smažou uložené trajektorie tohoto mikrotubulu na tomto kanálu pro všechny v projektu a zahodí se zde neuložené změny. Kymograf se vrátí k automatické detekci.',
      redetect: 'Znovu detekovat',
      redetectTitle: 'Nahradit trajektorie novou automatickou detekcí?',
      redetectBody:
        'Nahradí se všechny trajektorie na tomto kymografu. Vrátit to můžete pomocí Ctrl+Z.',
      redetecting: 'Detekuji…',
      detection: 'Detekce',
      minIntensityRedetect: 'Uplatní se při „Znovu detekovat“.',
      tools: 'Nástroje trajektorií',
      downloadMatrix: 'CSV intenzit',
      downloadTracksMeasuring:
        'K dispozici, jakmile budou trajektorie znovu změřeny',
    },
    page: {
      loading: 'Načítám mikrotubuly…',
      loadFailed: 'Mikrotubuly tohoto videa se nepodařilo načíst.',
      channelCoverage:
        'Tento kanál nemá na některých snímcích videa obraz, proto pro něj kymograf není.',
      trackGone:
        'Tento mikrotubulus už ve videu není (video bylo znovu sledováno).',
      saved: 'Trajektorie uloženy',
      saveFailed: 'Uložení se nezdařilo. Vaše změny tu zůstávají.',
      transientBanner:
        'Tento polylajn není sledován napříč snímky. Jeho kymograf si můžete prohlédnout, ale jeho trajektorie nelze uložit.',
      pointsDropped:
        'Body na smazaných snímcích byly z trajektorií odstraněny (počet snímků: {{count}}).',
    },
    review: {
      banner:
        'Snímky změněné od uložení těchto trajektorií: {{count}}. Zkontrolujte je a pak zvolte Přijmout. Uložením se také označí jako zkontrolované.',
      accept: 'Přijmout',
      acceptDisabled: 'Nejdřív své změny uložte, nebo je vraťte zpět',
      acceptWaitsForImage: 'Počkejte, až se obrázek kymografu aktualizuje',
      accepted: 'Označeno jako zkontrolované',
    },
    refusal: {
      min_vertices: 'Trajektorie potřebuje alespoň 2 body.',
      not_increasing: 'Každý bod musí být časově později než předchozí.',
      not_earlier:
        'Při prodlužování začátku trajektorie musí být každý bod časově dříve než předchozí.',
      duplicate_row: 'Na tomto snímku už bod je.',
      outside_span: 'Klikněte se Shiftem mezi dva body vybrané trajektorie.',
      too_many_points:
        'Tato trajektorie už má nejvyšší povolený počet bodů ({{max}}).',
      too_many_trajectories:
        'Tento kymograf už má nejvyšší povolený počet trajektorií ({{max}}).',
      same_time_index: 'Dva body na stejném snímku nelze spojit.',
      endpoint: 'Trajektorii nelze rozdělit na jejím konci.',
      no_crossing:
        'Úsečka vybranou trajektorii neprotíná. Klikněte na dva body na opačných stranách trajektorie.',
      not_found: 'Tato trajektorie už neexistuje.',
      piece_dropped: 'Část kratší než 2 body byla odstraněna.',
    },
  },
  segmenter: {
    dashboard: {
      title: 'Segmentátor',
      subtitle:
        'Datové sady pro anotaci polygonů s malým počtem příkladů a vlastním trénováním',
      newDataset: 'Nová datová sada',
      noDatasets: 'Zatím žádné datové sady.',
      createFirst: 'Vytvořit první datovou sadu',
      deleteDataset: 'Smazat datovou sadu',
      imageCount: '{{count}} obrázek(ů)',
      createDialogTitle: 'Nová datová sada',
      createDialogDescription:
        'Datové sady seskupují neoznačené obrázky, které budete anotovat vlastními třídami.',
      nameLabel: 'Název datové sady',
      namePlaceholder: 'např. Jádra — kolo 1',
      creating: 'Vytváření…',
      create: 'Vytvořit',
      deleteConfirmTitle: 'Smazat datovou sadu?',
      deleteConfirmDescription:
        'Tímto trvale smažete „{{name}}“ a všechny její obrázky, třídy a anotace. Tuto akci nelze vrátit zpět.',
      cancel: 'Zrušit',
      deleting: 'Mazání…',
      delete: 'Smazat',
      loadFailed: 'Nepodařilo se načíst datové sady',
      created: 'Datová sada byla vytvořena',
      createFailed: 'Nepodařilo se vytvořit datovou sadu',
      deleted: 'Datová sada byla smazána',
      deleteFailed: 'Nepodařilo se smazat datovou sadu',
    },
    datasetDetail: {
      backLabel: 'Zpět na datové sady',
      loading: 'Načítání…',
      imageCount: '{{count}} obrázek(ů)',
      noImages: 'Zatím žádné obrázky. Přetáhněte je nahoru pro začátek.',
      annotated: 'Anotováno',
      deleteImage: 'Smazat obrázek',
      deleteConfirmTitle: 'Smazat obrázek?',
      deleteConfirmDescription:
        'Tímto trvale smažete „{{name}}“ a jeho anotaci. Tuto akci nelze vrátit zpět.',
      cancel: 'Zrušit',
      deleting: 'Mazání…',
      delete: 'Smazat',
      loadFailed: 'Nepodařilo se načíst datovou sadu',
      deleteFailed: 'Nepodařilo se smazat obrázek',
    },
    upload: {
      skippedVideo:
        '{{count}} soubor(ů) přeskočeno — segmentátor přijímá pouze statické obrázky',
      success: '{{count}} obrázek(ů) nahráno',
      partialFail:
        '{{uploaded}} nahráno, {{failed}} se nezdařilo — zkontrolujte formát a velikost',
      failed: 'Nahrávání se nezdařilo',
    },
    classes: {
      panelTitle: 'Třídy',
      newClass: 'Nová třída',
      loading: 'Načítání tříd…',
      empty: 'Zatím žádné třídy. Vytvořte jednu a začněte anotovat.',
      renameLabel: 'Přejmenovat třídu',
      deleteLabel: 'Smazat třídu',
      unclassified: 'Nezařazeno',
      unknown: 'Neznámá třída',
      activeClass: 'Aktivní třída',
      pickerEmpty: 'Zatím žádné třídy — před kreslením vytvořte alespoň jednu.',
      dialogTitleCreate: 'Nová třída',
      dialogTitleRename: 'Přejmenovat třídu',
      dialogDescription:
        'Zadejte název třídy a barvu, kterou se budou vykreslovat její polygony.',
      nameLabel: 'Název třídy',
      namePlaceholder: 'např. Jádro',
      colorLabel: 'Barva',
      cancel: 'Zrušit',
      create: 'Vytvořit',
      save: 'Uložit',
      loadFailed: 'Nepodařilo se načíst třídy',
      createFailed: 'Nepodařilo se vytvořit třídu',
      nameClash: 'Třída s tímto názvem již existuje',
      renameFailed: 'Nepodařilo se přejmenovat třídu',
      deleteFailed: 'Nepodařilo se smazat třídu',
    },
    editor: {
      missingRouteParams:
        'V adrese chybí identifikátor datové sady nebo obrázku.',
      back: 'Zpět',
      selectMode: 'Výběr',
      drawPolygon: 'Kreslit polygon',
      editVertices: 'Upravit vrcholy',
      deletePolygon: 'Smazat polygon',
      undo: 'Zpět',
      redo: 'Znovu',
      zoomOut: 'Oddálit',
      zoomIn: 'Přiblížit',
      resetView: 'Obnovit zobrazení',
      save: 'Uložit',
      saveUnsaved: 'Uložit*',
      saved: 'Anotace byla uložena',
      saveFailed: 'Nepodařilo se uložit anotaci',
      loadFailed: 'Nepodařilo se načíst anotaci',
      saveDisabledLoadError:
        'Ukládání je zakázáno, dokud se anotace tohoto obrázku úspěšně nenačte — jinak byste mohli přepsat uloženou práci prázdnou anotací.',
      retry: 'Zkusit znovu',
      imageLoadFailed: 'Nepodařilo se načíst obrázek',
      imageAlt: 'Obrázek k anotaci',
      minVertices: 'Polygon musí mít alespoň 3 body',
    },
    polygonList: {
      title: 'Polygony ({{count}})',
      empty:
        'Zatím žádné polygony. Přepněte na „Kreslit polygon“ a klikněte do obrázku.',
      instance: 'Instance {{id}}',
      points: '{{count}} bodů',
      changeClass: 'Změnit třídu',
      delete: 'Smazat polygon',
    },
  },
  kymographProject: {
    view: { label: 'Zobrazit', frames: 'Snímky', kymographs: 'Kymografy' },
    channel: 'Kanál',
    loading: 'Načítání kymografů…',
    section: {
      frames: 'Snímky: {{count}}',
      microtubules: 'Mikrotubuly: {{count}}',
      microtubulesUnknown: 'Mikrotubuly: –',
      edited: 'Upraveno: {{count}}',
      needsReview: 'Ke kontrole: {{count}}',
      channelMissing:
        'Toto video nemá kanál {{channel}}; zobrazuje se {{fallback}}.',
      empty: 'Toto video nemá žádné sledované mikrotubuly.',
      loadFailed: 'Mikrotubuly tohoto videa se nepodařilo načíst.',
      retry: 'Zkusit znovu',
      showMore: 'Zobrazit další ({{count}})',
    },
    card: {
      open: 'Otevřít {{label}} v editoru kymografu',
      pending: 'Vykresluje se…',
      unavailable: 'Bez náhledu',
      edited: 'Upraveno',
      needsReview: 'Ke kontrole',
    },
  },
  videoTracking: {
    panelTitle: 'Sledování napříč snímky',
    state: {
      pending: 'Čeká',
      running: 'Probíhá',
      failed: 'Selhalo',
    },
    exportsWait:
      'Export těchto videí počká, až jejich sledování skončí, aby obsahoval ID stop (a rychlosti růstu mikrotubulů).',
    failedHint:
      'Video, jehož sledování selhalo, nemá ID stop (ani rychlosti růstu mikrotubulů). Nová segmentace kteréhokoli jeho snímku spustí sledování znovu.',
    doneToast: 'Sledování videa {{name}} skončilo',
    failedToast: 'Sledování videa {{name}} selhalo: video nemá ID stop',
    exportWaitStatus: 'Čeká se na dokončení sledování: {{videos}}…',
    exportNoticeRunning:
      'Sledování ještě neskončilo: {{videos}}. Export na ně počká, aby obsahoval ID stop (a rychlosti růstu mikrotubulů).',
    exportNoticeFailed:
      'Sledování selhalo: {{videos}}. Export pro ně nebude obsahovat ID stop (ani rychlosti růstu mikrotubulů).',
    exportFailedToast:
      'Exportováno bez ID stop, protože sledování selhalo: {{videos}}',
  },
  admin: {
    navLabel: 'Administrace',
    usersTitle: 'Registrovaní uživatelé',
    usersDescription:
      'Vyberte uživatele, za kterého se chcete přihlásit kvůli ladění a podpoře. Každá relace se zapisuje do auditního logu.',
    searchPlaceholder: 'Hledat podle e-mailu nebo jména',
    columnUsername: 'Uživatelské jméno',
    columnProjects: 'Projekty',
    columnRegistered: 'Registrace',
    badgeAdmin: 'Administrátor',
    logInAs: 'Přihlásit se jako',
    cannotImpersonateSelf: 'Toto je váš vlastní účet.',
    cannotImpersonateAdmin: 'Za jiného administrátora se přihlásit nelze.',
    impersonateFailed: 'Přihlášení za tohoto uživatele se nezdařilo.',
    loadUsersFailed: 'Seznam uživatelů se nepodařilo načíst.',
    moduleToggleFailed: 'Přístup k modulu se nepodařilo změnit.',
    noUsersFound: 'Hledání neodpovídá žádný uživatel.',
    pageOf: 'Stránka {{page}} z {{total}}',
    nextPage: 'Další',
    notAuthorizedTitle: 'Vyžadována práva administrátora',
    notAuthorizedDescription:
      'Tato stránka je dostupná pouze administrátorům platformy.',
    impersonationBannerTitle: 'Relace podpory.',
    impersonationBannerViewing: 'Prohlížíte si účet uživatele',
    impersonationBannerSignedInAs: '— přihlášeni jste jako',
    returnToUserList: 'Zpět na seznam uživatelů',
    stopImpersonationFailed: 'Relaci podpory se nepodařilo ukončit.',
  },
};
