export default {
  common: {
    appName: 'SpheroSeg',
    loading: 'Laden...',
    save: 'Speichern',
    cancel: 'Abbrechen',
    apply: 'Anwenden',
    dismiss: 'Schließen',
    delete: 'Löschen',
    edit: 'Bearbeiten',
    actions: 'Aktionen',
    show: 'Anzeigen',
    hide: 'Ausblenden',
    create: 'Erstellen',
    search: 'Suchen',
    error: 'Fehler',
    success: 'Erfolg',
    back: 'Zurück',
    signIn: 'Anmelden',
    signUp: 'Registrieren',
    signOut: 'Abmelden',
    settings: 'Einstellungen',
    profile: 'Profil',
    dashboard: 'Dashboard',
    project: 'Projekt',
    projects: 'Projekte',
    polygon: 'Polygon',
    newProject: 'Neues Projekt',
    upload: 'Hochladen',
    uploadImages: 'Bilder hochladen',
    recentAnalyses: 'Aktuelle Analysen',
    noProjects: 'Keine Projekte gefunden',
    noImages: 'Keine Bilder gefunden',
    createYourFirst: 'Erstellen Sie Ihr erstes Projekt, um zu beginnen',
    tryAgain: 'Erneut versuchen',
    cancelling: 'Wird abgebrochen...',
    deleting: 'Wird gelöscht...',
    retry: 'Erneut versuchen',
    retrying: 'Neuer Versuch...',
    retryAttempt: 'Versuch {{attempt}} von {{max}}',
    retryingIn: 'Neuer Versuch in {{seconds}} Sekunden...',
    nextRetryIn: 'Nächster Versuch in {{seconds}}s',
    operationFailed: 'Vorgang fehlgeschlagen',
    unexpectedError: 'Ein unerwarteter Fehler ist aufgetreten',
    failedToLoad: 'Laden fehlgeschlagen',
    loadingFailed: 'Laden fehlgeschlagen. Bitte versuchen Sie es erneut.',
    networkError: 'Netzwerkfehler. Bitte überprüfen Sie Ihre Verbindung.',
    refreshPage: 'Seite aktualisieren',
    tryAgainLater: 'Bitte versuchen Sie es später erneut',
    email: 'E-Mail',
    password: 'Passwort',
    name: 'Name',
    description: 'Beschreibung',
    date: 'Datum',
    status: 'Status',
    images: 'Bilder',
    image: 'Bild',
    projectName: 'Projektname',
    projectDescription: 'Projektbeschreibung',
    theme: 'Design',
    language: 'Sprache',
    light: 'Hell',
    dark: 'Dunkel',
    system: 'System',
    account: 'Konto',
    notifications: 'Benachrichtigungen',
    passwordConfirm: 'Passwort bestätigen',
    manageAccount: 'Konto verwalten',
    documentation: 'Dokumentation',
    changePassword: 'Passwort ändern',
    deleteAccount: 'Konto löschen',
    termsOfService: 'Nutzungsbedingungen',
    privacyPolicy: 'Datenschutzerklärung',
    createAccount: 'Konto erstellen',
    signInToAccount: 'Bei Ihrem Konto anmelden',
    sort: 'Sortieren',
    no_preview: 'Keine Vorschau',
    openMenu: 'Menü öffnen',
    logOut: 'Abmelden',
    pageNotFound: 'Ups! Seite nicht gefunden',
    returnToHome: 'Zurück zur Startseite',
    next: 'Weiter',
    copy: 'Kopieren',
    noImage: 'Kein Bild',
    untitledImage: 'Unbenanntes Bild',
    rename: 'Umbenennen',
    getStarted: 'Erste Schritte',
    learnMore: 'Mehr erfahren',
    close: 'Schließen',
    redirectingToDashboard: 'Weiterleitung zum Dashboard...',
  },
  landing: {
    hero: {
      eyebrow:
        'Segmentierung biomedizinischer Bilder · ÚTIA, Tschechische Akademie der Wissenschaften',
      title: 'Segmentierung für jede Probe, die Sie aufnehmen.',
      subtitle:
        'Sphäroide und ihr Zerfall, Wunden aus dem Scratch-Assay, Spermienmorphologie, Mikrotubuli-Filamente, Mikrokapseln, Neuronen und ihre Fortsätze — für jeden Typ ein trainiertes Modell, für alle ein Editor und ein Export, den ImageJ, COCO und YOLO bereits verstehen.',
      getStarted: 'Loslegen',
      learnMore: 'Was die Plattform kann',
      backupNoticeTitle: 'Behalten Sie eine eigene Kopie Ihrer Aufnahmen.',
      backupNotice:
        'Hochgeladene Bilddateien werden nicht gesichert. Ihr Konto, Ihre Projekte und die Segmentierungsergebnisse werden täglich gesichert.',
    },
    specimens: {
      trayLabel: 'Probe wählen',
      spheroid: {
        label: 'Sphäroid',
        detail:
          'Hellfeld, 2048 × 2048. Ein Tumorsphäroid, von HRNet rot umrissen — genau die Kontur, die Ihnen der Editor zur Korrektur übergibt.',
        alt: 'Hellfeldaufnahme eines einzelnen Tumorsphäroids, dessen Segmentierungskontur rot eingezeichnet ist.',
      },
      disintegration: {
        label: 'Zerfallendes Sphäroid',
        detail:
          'Hellfeld, 2048 × 2048, 48 Stunden nach Beginn eines Zerfallsassays. Der dichte Kern ist grün, jede abgelöste Zelle rot. Genau aus dieser Trennung werden der Anteil außerhalb des Kerns und der Zerfallsindex berechnet.',
        alt: 'Hellfeldaufnahme eines zerfallenden Sphäroids: der dichte Kern grün umrissen, jede abgelöste Zelle rot.',
      },
      wound: {
        label: 'Wunde aus dem Scratch-Assay',
        detail:
          'Scratch-Assay, 2048 × 2048. Die offene Wunde ist die rote Grenze; die Zellinseln darin sind blau und werden von der Wundfläche abgezogen.',
        alt: 'Scratch-Assay-Aufnahme mit rot umrissener offener Wunde und vier blau umrissenen Zellinseln darin.',
      },
      sperm: {
        label: 'Spermienmorphologie',
        detail:
          'Hellfeld, 1360 × 1024. Jede Zelle wird als drei Polylinien statt als eine Fläche geführt — Kopf grün, Mittelstück bernsteinfarben, Schwanz cyan — damit sich jeder Abschnitt einzeln vermessen lässt.',
        alt: 'Hellfeldaufnahme zweier Spermien, jedes nachgezeichnet von drei farbigen Polylinien: grüner Kopf, bernsteinfarbenes Mittelstück, cyanfarbener Schwanz.',
      },
      microtubule: {
        label: 'Mikrotubuli-Filamente',
        detail:
          'IRM-Zeitraffer, Bild 30. Jedes Filament bekommt seine eigene Mittellinie, und seine Farbe stammt aus der Track-ID — die es über die gesamte Aufnahme behält, sodass ein Kymograph einem bestimmten Filament folgt und nicht dem gerade nächstgelegenen.',
        alt: 'Aufnahme von Mikrotubuli im Interferenz-Reflexions-Kontrast, jedes Filament durch eine Mittellinie in eigener Farbe nachgezeichnet.',
      },
      microcapsule: {
        label: 'Mikrokapseln',
        detail:
          'Hellfeld, 1280 × 1024. Zwei vollständige Kapseln sind rot umrissen — für genau diese gibt es Fläche, Umfang und Kompaktheit. Die vom Bildrand angeschnittenen Kapseln tragen keinen roten Umriss: das Modell markiert sie, und die Statistik lässt sie weg.',
        alt: 'Hellfeldaufnahme von Mikrokapseln, die zwei vollständigen rot umrissen, die vom Bildrand angeschnittenen ohne Umriss.',
      },
      neurite: {
        label: 'Neuriten & Somata',
        detail:
          'Konfokale Fluoreszenz, Tubulin-Kanal — ein Ausschnitt von 1400 × 1400 aus einer Aufnahme von 6657 × 6664. Jedes Neuron wird zweigeteilt: der Zellkörper in Magenta, jeder Fortsatz in Cyan, sodass Somazahl und Fortsatzlänge getrennt gemessen werden und nicht als ein einziger Fleck.',
        alt: 'Konfokale Fluoreszenzaufnahme kultivierter Neuronen, jeder Zellkörper magenta umrissen und die davon ausgehenden Fortsätze cyan umrissen.',
      },
    },
    about: {
      badge: 'Wer dahintersteht',
      title: 'Woher die Plattform kommt',
      developedByIntro: 'Unsere Plattform wurde von Ing.',
      developerName: 'Michal Průšek',
      developedByRest:
        ', Doktorand an der Fakultät für Kernwissenschaften und Physikalisches Ingenieurwesen (FJFI) an der Tschechischen Technischen Universität Prag und wissenschaftlicher Mitarbeiter am Institut für Informationstheorie und Automatisierung der Tschechischen Akademie der Wissenschaften (ÚTIA), unter der Leitung von Ing. Adam Novozámský, Ph.D., und Prof. Ing. Filip Šroubek, Ph.D., DSc. entwickelt.',
      description2:
        'Dieses Projekt ist eine Zusammenarbeit mit der Gruppe von Ing. Silvie Rimpelová, Ph.D. vom Institut für Biochemie und Mikrobiologie der UCT Prag (VŠCHT Praha).',
      description3:
        'Es begann bei Tumorsphäroiden und wuchs mit den Experimenten, die unsere Kooperationspartner mitbrachten: Zerfallsassays, Wunden aus dem Scratch-Assay, Spermienmorphologie, Mikrotubuli-Zeitraffer, Mikrokapseln und kultivierte Neuronen. Jeder Probentyp hat sein eigenes trainiertes Modell, seine eigenen Metriken und seinen eigenen Export — dahinter steht ein Editor.',
      contactText: 'Für Anfragen kontaktieren Sie uns bitte unter',
      supportText:
        'Wenn Sie das Projekt finanziell unterstützen möchten, schreiben Sie mir bitte an',
    },
    citation: {
      badge: 'Zitieren',
      title: 'So zitieren Sie SpheroSeg',
      intro:
        'Wenn SpheroSeg zu Ihrer Forschung beigetragen hat, zitieren Sie es bitte. Die Referenz hängt vom verwendeten Modul ab, wählen Sie es daher unten aus:',
      copyBibtex: 'BibTeX kopieren',
      copied: 'BibTeX in die Zwischenablage kopiert',
      copyFailed:
        'Kopieren fehlgeschlagen. Markieren Sie den Text und kopieren Sie ihn manuell.',
      modulesLabel: 'Modul',
      otherModule: 'Anderes Modul / SpheroSeg als Ganzes',
      notes: {
        dinov3:
          'Diese Gewichte sind ein abgeleitetes Werk von DINOv3 und stehen unter der DINOv3-Lizenz: Wenn Sie damit erzielte Ergebnisse veröffentlichen, geben Sie die Verwendung von DINOv3 an.',
      },
    },
    acknowledgments: {
      badge: 'Danksagungen',
      title: 'Besonderer Dank',
      lukasIntro: 'Wir danken',
      lukasName: 'Lukáš Veškrna',
      lukasContribution:
        'für den Beitrag des kompletten Wundheilungs-Segmentierungsmoduls zu dieser Plattform.',
      visitPage: 'Seite besuchen',
      // Heading only: the e-INFRA CZ formula itself is shown in English
      // in every locale (src/lib/einfraAcknowledgement.ts).
      computeLabel: 'Rechenressourcen',
    },
    cta: {
      title: 'Bringen Sie Ihre eigenen Bilder mit.',
      subtitle:
        'Legen Sie ein Projekt an, wählen Sie den Probentyp und laden Sie eine Bildserie hoch. Das Modell läuft auf der GPU, und das Ergebnis öffnet sich direkt im Editor, bereit zur Korrektur.',
      cardDescription: 'Die Registrierung ist offen — keine Einladung nötig',
      createAccount: 'Konto erstellen',
    },
    features: {
      badge: 'Was sie leistet',
      title: 'Ein Editor, egal was auf dem Objektträger liegt',
      subtitle:
        'Jeder Probentyp bekommt sein eigenes Modell und seine eigenen Metriken. Alles danach — Bearbeiten, Verfolgen, Exportieren — ist derselbe Arbeitsablauf.',
      cards: {
        models: {
          title: 'Ein Modell je Probentyp',
          description:
            'Sie wählen den Probentyp beim Anlegen des Projekts, und es werden nur die passenden Modelle angeboten. Allein Sphäroide haben fünf, vom 200-ms-U-Net bis zum Mamba-Bottleneck für Bilder aus einem unbekannten Mikroskop.',
        },
        stacks: {
          title: 'Zeitraffer und Stapel, nicht nur Einzelbilder',
          description:
            'MP4, AVI, MOV, MKV und WebM, mehrseitige TIFFs und Nikon ND2 werden als ein Element hochgeladen und in Einzelbilder aufgefaltet. Mehrkanalige Aufnahmen behalten ihre Kanäle, und Sie bestimmen, aus welchem das Modell liest.',
        },
        tracking: {
          title: 'Identität, die den Bildregler übersteht',
          description:
            'Mikrotubuli werden von Bild zu Bild über die Kurvengeometrie zugeordnet, sodass ein Filament ID und Farbe über die gesamte Aufnahme behält — und ein Kymograph genau dieses Filament vermisst, nicht das gerade nächstgelegene.',
        },
        corrections: {
          title: 'Alles von Hand korrigierbar',
          description:
            'Stützpunkte ziehen, ein verschmolzenes Objekt teilen, Punkte auf einer Kontur ergänzen, zwei Polylinien verbinden, eine Klasse umbenennen. Änderungen werden beim Bild gespeichert, nicht nur im Browser gehalten.',
        },
        measurements: {
          title: 'Zahlen, in Dateien, die andere Werkzeuge öffnen',
          description:
            'Fläche, Umfang, Feret-Durchmesser, Polylinienlänge und Intensität pro Kanal — exportiert als XLSX sowie als COCO, YOLO, ImageJ-ROI-Sets und CVAT-Annotationen.',
        },
        batch: {
          title: 'Auf ein ganzes Experiment ausgelegt',
          description:
            'Stapel von bis zu 10 000 Bildern laufen auf der GPU, und die Warteschlange stellt zurück, wen sie gerade bedient hat — so blockiert ein 600-Bilder-Zeitraffer nicht alle anderen.',
        },
      },
    },
  },
  dashboard: {
    manageProjects: 'Verwalten Sie Ihre Forschungsprojekte und Analysen',
    projectGallery: 'Projektgalerie',
    projectGalleryDescription:
      'Durchsuchen und verwalten Sie alle Ihre Segmentierungsprojekte',
    statsOverview: 'Statistik-Übersicht',
    totalProjects: 'Projekte gesamt',
    activeProjects: 'Aktive Projekte',
    totalImages: 'Bilder gesamt',
    totalAnalyses: 'Analysen gesamt',
    lastUpdated: 'Zuletzt aktualisiert',
    noProjectsDescription:
      'Sie haben noch keine Projekte erstellt. Erstellen Sie Ihr erstes Projekt, um zu beginnen.',
    noImagesDescription: 'Laden Sie einige Bilder hoch, um zu beginnen',
    searchProjectsPlaceholder: 'Projekte und Ordner suchen…',
    searchResults: '{{count}} Treffer für „{{query}}“ in allen Ordnern',
    searchNoResults: 'Kein Name in irgendeinem Ordner passt dazu.',
    clearSearch: 'Suche löschen',
    searchImagesPlaceholder: 'Bilder nach Namen suchen...',
    sortBy: 'Sortieren nach',
    name: 'Name',
    lastChange: 'Letzte Änderung',
    status: 'Status',
    stats: {
      totalProjects: 'Projekte gesamt',
      totalProjectsDesc: 'Aktive Studien',
      processedImages: 'Verarbeitete Bilder',
      processedImagesDesc: 'Erfolgreich segmentiert',
      uploadedToday: 'Heute hochgeladen',
      uploadedTodayDesc: 'Mikroskopiebilder',
      storageUsed: 'Genutzter Speicher',
      totalSpaceUsed: 'Gesamt genutzter Speicher',
      averagePerImage: '~{{size}} MB pro Bild',
      loadFailed:
        'Die Statistiken konnten nicht geladen werden. Laden Sie die Seite neu, um es erneut zu versuchen.',
    },
    completed: 'Abgeschlossen',
    processing: 'Verarbeitung',
    pending: 'Ausstehend',
    failed: 'Fehlgeschlagen',
    storageUsed: 'Genutzter Speicher',
  },
  projects: {
    createProject: 'Neues Projekt erstellen',
    createProjectDesc:
      'Fügen Sie ein neues Projekt hinzu, um Ihre Mikroskopiebilder und Analysen zu organisieren.',
    projectType: 'Projekttyp',
    selectProjectType: 'Projekttyp auswählen…',
    renameProject: 'Projekt umbenennen',
    projectRenamed: 'Projekt umbenannt',
    projectRenameFailed: 'Projekt konnte nicht umbenannt werden',
    projectTypeUpdated: 'Projekttyp aktualisiert',
    failedToUpdateProject: 'Projekt konnte nicht aktualisiert werden',
    changeProjectType: 'Projekttyp ändern',
    pixelSize: 'Pixelgröße (µm/px)',
    pixelSizeUnset: 'nicht gesetzt',
    pixelSizeHint:
      'Bilder zwischen 0,64 und 2,56 µm/px werden auf die 1,28 µm/px umgerechnet, bei denen das Sphäroid-Zerfallsmodell validiert wurde; andere werden so segmentiert, wie sie hochgeladen wurden, und 2048 × 2048-Bilder mit 1,28 µm/px brauchen nichts. Gilt für neue Segmentierungen.',
    pixelSizeHintFilopodia:
      'MEDUSA skaliert jedes Bild auf 0,0968 µm/px, die Auflösung des Trainings. Ein Film, dessen TIFF die Pixelgröße enthält, nutzt sie pro Bild; dieser Wert ist der Ersatz. Bilder ohne Pixelgröße werden nicht segmentiert.',
    pixelSizeInvalid:
      'Geben Sie eine Pixelgröße zwischen {{min}} und {{max}} µm/px ein oder lassen Sie das Feld leer.',
    pixelSizeUpdated:
      'Pixelgröße gespeichert; sie gilt für neue Segmentierungen',
    pixelSizeUpdateFailed: 'Pixelgröße konnte nicht gespeichert werden',
    typeChangeSegmentationsWarning:
      '{{count}} bestehende Segmentierungen entsprechen möglicherweise nicht mehr dem Exportformat "{{type}}". Erneut segmentieren, um Metriken zu aktualisieren.',
    verified: 'Verifiziert',
    toggleVerified: 'Verifizierung umschalten',
    projectVerified: 'Projekt als verifiziert markiert',
    projectUnverified: 'Verifizierung des Projekts wurde entfernt',
    failedToUpdateVerified:
      'Verifizierungsstatus konnte nicht aktualisiert werden',
    types: {
      spheroid: 'Sphäroide (Standard)',
      spheroid_invasive: 'Zerfallene Sphäroide',
      wound: 'Wundheilung',
      sperm: 'Spermien',
      microtubules: 'Mikrotubuli',
      microcapsule: 'Mikrokapseln',
      neurite: 'Neuriten und Somata',
      filopodia: 'MEDUSA',
    },
    projectNamePlaceholder: 'z.B. HeLa-Zellen, Platte 3',
    projectDescPlaceholder: 'z.B. Resistenz-Screening, 48-h-Zeitreihe',
    creatingProject: 'Erstelle...',
    duplicateProject: 'Duplizieren',
    shareProject: 'Teilen',
    deleteProject: 'Löschen',
    openProject: 'Projekt öffnen',
    confirmDelete: 'Sind Sie sicher, dass Sie dieses Projekt löschen möchten?',
    projectCreated: 'Projekt erfolgreich erstellt',
    projectDeleted: 'Projekt erfolgreich gelöscht',
    viewProject: 'Projekt anzeigen',
    projectImages: 'Projektbilder',
    projectSelection: 'Projektauswahl',
    selectProject: 'Projekt auswählen',
    imageDeleted: 'Bild erfolgreich gelöscht',
    deleteImageError: 'Löschen des Bildes fehlgeschlagen',
    deleteImageFailed: 'Bildlöschung fehlgeschlagen',
    imagesQueuedForSegmentation:
      '{{count}} Bilder zur Segmentierungswarteschlange hinzugefügt',
    imageQueuedForResegmentation:
      'Bild zur Re-Segmentierung in die Warteschlange eingereiht',
    errorAddingToQueue: 'Fehler beim Hinzufügen zur Warteschlange',
    imageAlreadyProcessing: 'Bild wird bereits verarbeitet',
    processImageFailed: 'Bildverarbeitung fehlgeschlagen',
    selected: '{{count}} ausgewählt',
    deleteSelected: 'Ausgewählte löschen',
    segmentationCompleted: 'Segmentierung für Bild abgeschlossen',
    segmentationFailed: 'Segmentierung fehlgeschlagen',
    segmentationStarted: 'Segmentierung hat begonnen',
    segmentationCompleteWithCount:
      'Segmentierung abgeschlossen! {{count}} Objekte gefunden',
    failedToLoadProjects: 'Laden der Projekte fehlgeschlagen',
    projectNameRequired: 'Bitte geben Sie einen Projektnamen ein',
    mustBeLoggedIn: 'Sie müssen angemeldet sein, um ein Projekt zu erstellen',
    failedToCreateProject: 'Projekterstellung fehlgeschlagen',
    serverResponseInvalid: 'Serverantwort war ungültig',
    projectCreatedDesc: '"{{name}}" ist bereit für Bilder',
    descriptionOptional: 'Beschreibung (Optional)',
    noDescriptionProvided: 'Keine Beschreibung angegeben',
    deleteDialog: {
      title: 'Löschen bestätigen',
      description:
        'Sind Sie sicher, dass Sie {{count}} ausgewählte Bilder löschen möchten? Diese Aktion kann nicht rückgängig gemacht werden.',
    },
    deleteProjectDialog: {
      title: 'Projekt löschen?',
      description:
        '„{{name}}“ mit allen Bildern und Segmentierungen löschen? Diese Aktion kann nicht rückgängig gemacht werden.',
    },
    deleteImageDialog: {
      title: 'Bild löschen?',
      description:
        '„{{name}}“ und die zugehörige Segmentierung löschen? Diese Aktion kann nicht rückgängig gemacht werden.',
      videoTitle: 'Video löschen?',
      videoDescription:
        'Das Video „{{name}}“ mit allen Einzelbildern und deren Segmentierungen löschen? Diese Aktion kann nicht rückgängig gemacht werden.',
    },
    selectProjectHeader: 'Projekt Auswählen',
    noProjects: 'Keine Projekte gefunden',
  },
  errors: {
    noProjectOrUser: 'Fehler: Kein Projekt oder Benutzer ausgewählt',
    unknown: 'Unbekannter Fehler',
    network:
      'Netzwerkverbindungsfehler. Bitte überprüfen Sie Ihre Internetverbindung.',
    unauthorized: 'Zugriff verweigert. Bitte melden Sie sich erneut an.',
    forbidden: 'Sie haben keine Berechtigung für diese Aktion.',
    notFound: 'Die angeforderte Ressource wurde nicht gefunden.',
    conflict:
      'Diese E-Mail ist bereits registriert. Versuchen Sie sich anzumelden oder verwenden Sie eine andere E-Mail.',
    invalidCredentials:
      'Ungültige E-Mail oder Passwort. Bitte überprüfen Sie Ihre Anmeldedaten.',
    validation: 'Validierungsfehler. Bitte überprüfen Sie Ihre Eingabe.',
    general:
      'Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut.',
    server: 'Serverfehler. Bitte versuchen Sie es später erneut.',
    timeout: 'Anfrage-Timeout. Bitte versuchen Sie es erneut.',
    sessionExpired:
      'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an, um fortzufahren.',
    tooManyRequests:
      'Zu viele Anfragen. Bitte warten Sie einen Moment und versuchen Sie es erneut.',
    serverUnavailable:
      'Dienst vorübergehend nicht verfügbar. Bitte versuchen Sie es in einigen Minuten erneut.',
    clientError:
      'Anfragefehler. Bitte überprüfen Sie Ihre Eingabe und versuchen Sie es erneut.',
    emailAlreadyExists:
      'Diese E-Mail ist bereits registriert. Versuchen Sie sich anzumelden oder verwenden Sie eine andere E-Mail.',
    validationErrors: {
      projectNameRequired: 'Bitte geben Sie einen Projektnamen ein',
      projectTypeRequired: 'Bitte wählen Sie einen Projekttyp',
      loginRequired: 'Sie müssen angemeldet sein, um ein Projekt zu erstellen',
      emailRequired: 'E-Mail ist erforderlich',
      passwordRequired: 'Passwort ist erforderlich',
      invalidEmail: 'Bitte geben Sie eine gültige E-Mail-Adresse ein',
      passwordTooShort: 'Das Passwort muss mindestens 6 Zeichen lang sein',
      passwordsDoNotMatch: 'Die Passwörter stimmen nicht überein',
      confirmationRequired: 'Bitte bestätigen Sie Ihre Aktion',
      fieldRequired: 'Dieses Feld ist erforderlich',
    },
    operations: {
      loadProject:
        'Das Projekt konnte nicht geladen werden. Überprüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
      saveProject:
        'Projektänderungen konnten nicht gespeichert werden. Bitte versuchen Sie es erneut.',
      uploadImage:
        'Das Bild konnte nicht hochgeladen werden. Überprüfen Sie das Dateiformat und die Größe.',
      deleteImage:
        'Das Bild kann nicht gelöscht werden. Versuchen Sie die Seite zu aktualisieren und die Aktion zu wiederholen.',
      processImage:
        'Bildverarbeitung fehlgeschlagen. Versuchen Sie ein anderes Bild oder kontaktieren Sie den Support.',
      segmentation:
        'Segmentierung fehlgeschlagen. Versuchen Sie ein anderes Modell oder passen Sie die Einstellungen an.',
      export:
        'Datenexport fehlgeschlagen. Überprüfen Sie, ob Daten verfügbar sind.',
      login:
        'Anmeldung fehlgeschlagen. Überprüfen Sie Ihre E-Mail und Ihr Passwort.',
      logout:
        'Abmeldung fehlgeschlagen. Versuchen Sie, Ihren Browser zu schließen.',
      register:
        'Registrierung fehlgeschlagen. Diese E-Mail wird möglicherweise bereits verwendet.',
      updateProfile:
        'Das Profil konnte nicht aktualisiert werden. Überprüfen Sie die angegebenen Informationen.',
      changePassword:
        'Das Passwort konnte nicht geändert werden. Überprüfen Sie Ihr aktuelles Passwort.',
      deleteAccount:
        'Das Konto konnte nicht gelöscht werden. Kontaktieren Sie den Support für Hilfe.',
      resetPassword:
        'Passwort-Reset fehlgeschlagen. Überprüfen Sie die angegebene E-Mail-Adresse.',
      updateConsent:
        'Einwilligungseinstellungen konnten nicht aktualisiert werden. Bitte versuchen Sie es erneut.',
      unshareProject:
        'Projekt konnte nicht aus geteilten Projekten entfernt werden',
      deleteProject:
        'Das Projekt kann nicht gelöscht werden. Stellen Sie sicher, dass Sie die erforderlichen Berechtigungen haben.',
    },
    deleteAnnotations: 'Anmerkungen konnten nicht gelöscht werden',
    deleteImages: 'Fehler beim Löschen der ausgewählten Bilder',
    contexts: {
      dashboard: 'Dashboard-Fehler',
      project: 'Projekt-Fehler',
      image: 'Bild-Fehler',
      segmentation: 'Segmentierung-Fehler',
      export: 'Export-Fehler',
      auth: 'Authentifizierung-Fehler',
      profile: 'Profil-Fehler',
      settings: 'Einstellungen-Fehler',
    },
  },
  images: {
    uploadImages: 'Bilder oder Videos hochladen',
    dragDrop: 'Bilder oder Videos hier hineinziehen',
    clickToSelect: 'oder klicken Sie, um Dateien auszuwählen',
    acceptedFormats:
      'Bilder: JPEG, PNG, TIFF, BMP (max. 20 MB) — Videos: MP4, AVI, MOV, MKV, WebM, ND2, mehrseitige TIFFs (max. 100 GB)',
    uploadProgress: 'Upload-Fortschritt',
    readyToUpload: 'Bereit zum Hochladen',
    uploadingTo: 'Wählen Sie zuerst ein Projekt aus',
    currentProject: 'Aktuelles Projekt',
    autoSegment: 'Bilder nach Upload automatisch segmentieren',
    uploadCompleted: 'Upload abgeschlossen',
    uploadFailed: 'Upload fehlgeschlagen',
    imagesUploaded: 'Bilder erfolgreich hochgeladen',
    imagesFailed: 'Hochladen der Bilder fehlgeschlagen',
    viewAnalyses: 'Analysen anzeigen',
    noAnalysesYet: 'Noch keine Analysen',
    runAnalysis: 'Analyse ausführen',
    viewResults: 'Ergebnisse anzeigen',
    dropImagesHere: 'Dateien hier ablegen...',
    selectProjectFirst: 'Bitte wählen Sie zuerst ein Projekt aus',
    registerChannels: {
      promptTitle: 'Kanäle registrieren?',
      help: 'Korrigiert beim Hochladen kleine Verschiebungen zwischen Kanälen, indem jeder am ersten ausgerichtet wird (nur Translation).',
      confirm: 'Registrieren & hochladen',
      decline: 'Ohne Registrierung hochladen',
      confirmNext: 'Registrieren',
      declineNext: 'Nicht registrieren',
    },
    flatField: {
      promptTitle: 'Ungleichmäßige Ausleuchtung korrigieren?',
      help: 'Das TIRF-Licht ist in der Mitte des Bildfelds stärker als am Rand, sodass derselbe Mikrotubulus in der Mitte heller aussieht. Wenn Sie Ja wählen, werden beim Hochladen die Bilder selbst korrigiert: Editor, Segmentierung, Kymographen und exportierte Intensitäten verwenden dann die korrigierten Bilder. Das lässt sich später nicht ausschalten; die Originaldaten bleiben wie aufgenommen erhalten. Die Korrektur braucht eine Aufnahme einer fluoreszierenden Lösung mit demselben Objektiv, Laser, TIRF-Winkel und derselben Vergrößerung, auf demselben Teil des Kamerachips wie das Video oder auf einem größeren, wenn beide Dateien .nd2 sind. Das Video selbst taugt nicht als Referenz: Ein rohes TIRF-Bild besteht größtenteils aus dem Kamera-Offset und wirkt deshalb gleichmäßig, auch wenn die Ausleuchtung es nicht ist.',
      decline: 'Nein, wie aufgenommen hochladen',
      confirm: 'Ja, Bilder korrigieren',
      upload: 'Korrigieren & hochladen',
      pick: 'Referenzdateien auswählen',
      pickHint:
        'Eine .nd2- oder .tif-Datei einer fluoreszierenden Lösung pro Fluoreszenzkanal, zugeordnet über die Laserlinie (z. B. 488) oder die Wellenlänge. Eine einkanalige .tif nennt ihre Linie im Dateinamen (InSol 488.tif). IRM wird nie korrigiert.',
      remove: '{{name}} entfernen',
      needReference:
        'Wählen Sie eine Referenzdatei, oder gehen Sie zurück und laden Sie ohne Korrektur hoch.',
      stillImages:
        'Korrigiert werden nur Videos und Stapel (.nd2, mehrseitige .tif); Einzelbilder werden unverändert hochgeladen.',
      tooLarge:
        '{{name}} ist größer als 1 GB; eine Lösungsreferenz besteht aus wenigen Bildern.',
      tooMany: 'Höchstens {{max}} Referenzdateien.',
      wrongType:
        '{{name}}: Eine Referenz muss eine .nd2- oder .tif-Datei sein.',
      applied:
        '{{file}}: Die Bilder von {{channels}} wurden auf ungleichmäßige Ausleuchtung korrigiert.',
      notApplied:
        '{{file}}: Die Bilder von {{channel}} wurden nicht auf ungleichmäßige Ausleuchtung korrigiert und bleiben wie aufgenommen, {{reason}}.',
      nothingToCorrect:
        '{{file}}: Nichts wurde auf ungleichmäßige Ausleuchtung korrigiert, die Datei enthält keinen Fluoreszenzkanal eines Videos.',
      reason: {
        noReference:
          'keine Referenzdatei passt dazu (nennen Sie die Laserlinie im Kanalnamen oder bei einer Datei mit nur einem Kanal im Dateinamen, z. B. 488)',
        ambiguous:
          'mehrere Referenzen passen dazu: laden Sie für seine Laserlinie ein einziges Bild der Lösung hoch',
        unreadable: 'die Referenzdatei konnte nicht gelesen werden',
        sizeMismatch: 'die Referenz hat eine andere Bildgröße',
        otherSetup:
          'die Referenz wurde mit einer anderen Kamera, einem anderen Kameramodus oder einer anderen Vergrößerung aufgenommen oder auf einem Teil des Chips, der das Video nicht abdeckt',
        unsupportedData: 'seine Bilder sind keine rohen Kamerawerte',
        noPlanes:
          'es gibt kein Bild, aus dem sich der Kamera-Offset schätzen lässt',
        weakReference:
          'die Referenz ist gegenüber dem Hintergrund des Videos für ein verlässliches Profil zu dunkel',
        badFit:
          'die Referenz zeigt kein klares Ausleuchtungsprofil (ist es ein Bild der Probe statt der Lösung?)',
        otherLine: 'die Referenz gehört zu einer anderen Laserlinie',
        irmChannel: 'die Datei zeichnet ihn auf dem IRM-Lichtweg auf',
        lineConflict:
          'ein Kanalname und die in der Datei gespeicherte Laserlinie widersprechen sich',
        notSmooth:
          'die Referenz ist nicht glatt (eine Blase, ein Rand oder Schmutz)',
        saturated: 'die Referenz ist gesättigt (überbelichtet)',
        offsetMismatch:
          'die Referenz wurde mit einer anderen Kameraeinstellung aufgenommen',
        other: 'die Korrektur konnte nicht durchgeführt werden',
      },
      timeApart:
        '{{file}}: Die Referenz für {{channel}} wurde {{hours}} h vom Video entfernt aufgenommen. Wurde das Mikroskop dazwischen neu justiert, nehmen Sie eine neue auf.',
      otherAngle:
        '{{file}}: Die Referenz für {{channel}} wurde mit einem anderen TIRF-Winkel aufgenommen (Referenz {{reference}}, Video {{video}}), das Licht kann darauf also anders verteilt sein. Nehmen Sie die Lösung für eine verlässliche Korrektur mit dem Winkel des Videos auf.',
      levelUncertain:
        '{{file}}: {{channel}} wurde korrigiert, aber das Video hat wenig dunklen Hintergrund, aus dem sich der Wert ohne Licht bestimmen lässt; dunkle Stellen können um einige Zählwerte abweichen.',
    },
    projectRequired:
      'Sie müssen ein Projekt auswählen, bevor Sie Bilder hochladen können',
    pending: 'Ausstehend',
    uploading: 'Hochladen',
    processing: 'Verarbeitung',
    complete: 'Abgeschlossen',
    error: 'Fehler',
    imageDeleted: 'Bild erfolgreich gelöscht',
    deleteImageFailed: 'Löschen des Bildes fehlgeschlagen',
    deleteImageError: 'Fehler beim Löschen des Bildes',
    imageAlreadyProcessing: 'Bild wird bereits verarbeitet',
    processImageFailed: 'Bildverarbeitung fehlgeschlagen',
    upload: {
      inProgress:
        'Upload läuft. Sie können weiterarbeiten — den Fortschritt sehen Sie rechts unten.',
      uploading: '{{success}}/{{total}} Dateien werden hochgeladen',
      completed: '{{count}} Dateien erfolgreich hochgeladen',
      completedWithFailures:
        '{{success}} hochgeladen, {{failed}} fehlgeschlagen',
      failed: 'Upload fehlgeschlagen',
      cancelled: 'Upload abgebrochen',
      cancelButton: 'Upload abbrechen',
      preparing: '{{count}} Dateien werden vorbereitet...',
      /** Status line under the upload bar. Composed as a KEY in the
       *  upload state machine (which lives outside LanguageProvider and
       *  therefore cannot translate) and rendered here. */
      op: {
        interrupted: 'Upload durch Seitenaktualisierung unterbrochen',
        uploadingFile: 'Wird hochgeladen ({{index}}/{{total}})',
        processingFile: 'Wird verarbeitet ({{index}}/{{total}})',
        completedSummary:
          'Upload abgeschlossen: {{success}} erfolgreich, {{failed}} fehlgeschlagen',
        preparing: '{{count}} Dateien werden vorbereitet...',
        uploadingVideo: 'Video {{index}}/{{total}} wird hochgeladen',
        processingOnServer: 'Verarbeitung auf dem Server',
        uploadedWithFailures:
          '{{uploaded}} hochgeladen, {{failed}} fehlgeschlagen',
        uploadedOk: '{{count}} Dateien erfolgreich hochgeladen',
        uploadingFiles: '{{count}} Dateien werden hochgeladen...',
        countUploaded: '{{count}} hochgeladen',
        countFailed: '{{count}} fehlgeschlagen',
        countCancelled: '{{count}} abgebrochen',
        noFiles: 'keine Dateien verarbeitet',
        retryingChunk: 'Block {{index}} wird wiederholt (Versuch {{attempt}})',
        processingChunk: 'Block {{index}} von {{total}} wird verarbeitet',
        chunksDone: '{{done}} von {{total}} Blöcken abgeschlossen',
        uploadingChunk: 'Block {{index}} von {{total}} wird hochgeladen',
        persistingOriginal: 'Original wird gespeichert',
        extractingFramesStart: 'Bilder werden extrahiert',
        extractingFrames: 'Bilder werden extrahiert {{current}}/{{total}}',
        extractingFramesPct: 'Bilder werden extrahiert ({{percent}} %)',
        correctingDrift: 'Bilddrift wird korrigiert',
        correctingDriftPosition:
          'Bilddrift wird korrigiert (Position {{index}}/{{total}})',
        position: 'Position {{index}}/{{total}}',
        generatingThumbnail: 'Vorschaubild wird erzeugt',
        flatField: 'Ungleichmäßige Ausleuchtung wird korrigiert',
        persistingPositions: 'Positionen werden gespeichert',
        videoReady: 'Video bereit',
      },
      alreadyInProgress: 'Für dieses Projekt läuft bereits ein Upload',
      remaining: '~{{time}} verbleibend',
      project: 'Projekt:',
      view: 'Anzeigen',
      filesProgress: '{{success}} von {{total}} Dateien ({{percent}} %)',
      chunkProgress: 'Teil {{current}}/{{total}}',
    },
  },
  specimens: {
    preview: {
      byModel:
        'Echte Aufnahmen, die dieses Modell segmentiert hat, mit den Konturen, die es geliefert hat.',
      byType:
        'Echte Aufnahmen aus Projekten dieses Typs, mit der Segmentierung ihres Modells.',
      alt: 'Beispielaufnahme vom Typ {{type}} mit der von {{model}} erzeugten Segmentierung.',
    },
  },
  settings: {
    pageTitle: 'Einstellungen',
    profile: 'Profil',
    account: 'Konto',
    manageSettings: 'Ihre Kontoeinstellungen verwalten',
    appearance: 'Erscheinungsbild',
    api: 'API',
    apiKeys: {
      title: 'API-Schlüssel',
      description:
        'Mit API-Schlüsseln können Skripte und andere Programme SpheroSeg in Ihrem Namen über die öffentliche API nutzen. Ein Schlüssel gilt nur für die API: Er kann sich nicht in der App anmelden, Ihr Konto nicht ändern und keine anderen Schlüssel verwalten.',
      createTitle: 'Schlüssel erstellen',
      nameLabel: 'Name',
      namePlaceholder: 'z. B. Analyse-Pipeline',
      expiryLabel: 'Läuft ab',
      expiryNever: 'Nie',
      expiryDays: 'In {{days}} Tagen',
      create: 'Schlüssel erstellen',
      creating: 'Wird erstellt…',
      createdTitle: 'Ihr neuer API-Schlüssel',
      createdWarning:
        'Kopieren Sie ihn jetzt. Gespeichert wird nur ein Hash des Schlüssels, er kann daher nicht erneut angezeigt werden.',
      copy: 'Kopieren',
      copied: 'In die Zwischenablage kopiert',
      copyFailed:
        'Kopieren fehlgeschlagen. Markieren Sie den Schlüssel und kopieren Sie ihn manuell.',
      done: 'Ich habe ihn gespeichert',
      listTitle: 'Ihre Schlüssel',
      empty: 'Sie haben noch keine API-Schlüssel.',
      colName: 'Name',
      colKey: 'Schlüssel',
      colCreated: 'Erstellt',
      colLastUsed: 'Zuletzt verwendet',
      colExpires: 'Läuft ab',
      neverUsed: 'Nie',
      noExpiry: 'Nie',
      expired: 'Abgelaufen',
      revoke: 'Widerrufen',
      revokeTitle: 'Diesen Schlüssel widerrufen?',
      revokeDescription:
        'Alles, was den Schlüssel „{{name}}“ verwendet, funktioniert sofort nicht mehr. Dies kann nicht rückgängig gemacht werden.',
      revoked: 'API-Schlüssel widerrufen',
      loadFailed: 'Ihre API-Schlüssel konnten nicht geladen werden',
      createFailed: 'Der API-Schlüssel konnte nicht erstellt werden',
      revokeFailed: 'Der API-Schlüssel konnte nicht widerrufen werden',
      limitReached:
        'Sie haben das Limit von {{max}} Schlüsseln erreicht. Widerrufen Sie einen, den Sie nicht mehr verwenden.',
      impersonationForbidden:
        'Während der Imitation eines Benutzers können keine API-Schlüssel erstellt oder widerrufen werden.',
      usageTitle: 'Einen Schlüssel verwenden',
      usageDescription:
        'Senden Sie den Schlüssel im Authorization-Header jeder Anfrage:',
    },
    themeSettings: 'Design-Einstellungen',
    systemDefault: 'Systemstandard',
    languageSettings: 'Spracheinstellungen',
    selectLanguage: 'Sprache auswählen',
    accountSettings: 'Kontoeinstellungen',
    notificationSettings: 'Benachrichtigungseinstellungen',
    emailNotifications: 'E-Mail-Benachrichtigungen',
    pushNotifications: 'Push-Benachrichtigungen',
    profileSettings: 'Profileinstellungen',
    profileUpdated: 'Profil erfolgreich aktualisiert',
    profileUpdateFailed: 'Profilaktualisierung fehlgeschlagen',
    saveChanges: 'Änderungen speichern',
    savingChanges: 'Speichere...',
    notifications: {
      projectUpdates: 'Projekt-Updates',
      analysisCompleted: 'Analyse abgeschlossen',
      newFeatures: 'Neue Funktionen',
      marketingEmails: 'Marketing-E-Mails',
      billing: 'Rechnungsbenachrichtigungen',
    },
    personal: 'Persönliche Informationen',
    fullName: 'Vollständiger Name',
    organization: 'Organisation',
    department: 'Abteilung',
    publicProfile: 'Öffentliches Profil',
    bio: 'Biografie',
    makeProfileVisible: 'Mein Profil für andere Forscher sichtbar machen',
    dangerZone: 'Gefahrenbereich',
    deleteAccountWarning:
      'Sobald Sie Ihr Konto löschen, gibt es kein Zurück. Alle Ihre Daten werden dauerhaft gelöscht.',
    currentPassword: 'Aktuelles Passwort',
    newPassword: 'Neues Passwort',
    confirmNewPassword: 'Neues Passwort bestätigen',
    modelSelection: {
      models: {
        hrnet: {
          name: 'HRNet',
          description:
            'Schnelles und effizientes Modell für Echzeit-Segmentierung',
        },
        cbam: {
          name: 'CBAM-ResUNet',
          description:
            'Präzises Segmentierungsmodell mit Aufmerksamkeitsmechanismen',
        },
        unet_spherohq: {
          name: 'UNet (SpheroHQ)',
          description:
            'Beste Leistung auf SpheroHQ-Datensatz - optimiert für Sphäroid-Segmentierung mit ausgewogener Geschwindigkeit und Genauigkeit (~0.25s/Bild, 10 Bilder/s)',
        },
        spheroid_disintegration: {
          name: 'Sphäroid-Zerfall',
          description:
            'UNet++ mit EfficientNet-B5-Encoder — 3-Klassen-Segmentierung (Hintergrund / Korona / dichter Kern) zerfallender Sphäroide; sagt den Kern direkt voraus, auf den sich der Anteil außerhalb des Kerns und der Zerfallsindex beziehen (~0.7s/Bild)',
        },
        segformer: {
          name: 'SegFormer',
          description:
            'Transformer-basiertes Modell (SegFormer-B0) für Hellfeld-Sphäroide – höchste Genauigkeit (93% IoU) und sehr schnell (~13 ms/Bild)',
        },
        mamba_unet: {
          name: 'Mamba-UNet',
          description:
            'U-Net mit bidirektionalem Mamba (State-Space)-Bottleneck – beste Robustheit bei Out-of-Distribution-Bildern (unbekannte Optik, behandelte Proben, ungewöhnliche Morphologien)',
        },
        sperm: {
          name: 'Spermien-Morphologie',
          description:
            'Spermien-Morphologiemodell mit Skelettextraktion zur Messung von Kopf, Mittelstück und Schwanz',
        },
        sperm_2part: {
          name: 'Spermienmorphologie (Kopf + Schwanz)',
          description:
            'Zweiteiliges Spermienmodell: misst Kopf und Schwanz, ohne separates Mittelstück',
        },
        wound: {
          name: 'Wundheilung (Scratch-Assay)',
          description:
            'U-Net mit MiT-B5-Encoder (SegFormer) für binäre Wundsegmentierung in Scratch-Assay-Mikroskopie (~32 ms auf A5000, 90 % IoU auf externem Testdatensatz)',
        },
        microtubule: {
          name: 'Mikrotubuli (ResEnc-M + krümmungsbegrenzter Instancer)',
          description:
            'Instanz-Segmentierung für IRM-Mikrotubuli-Zeitrafferaufnahmen. Ein nnU-Net-ResEnc-M-Netz sagt den Filament-Vordergrund vorher, ein krümmungsbegrenzter Instancer trennt ihn in einzelne Centerlines und löst jede Kreuzung unter einer harten Schranke von 0,25 rad/px. Ausschließlich auf synthetischen Bildern trainiert — ohne menschliche Annotation. ~0,6–2,5 s/Bild; einziges Modell der Plattform mit nativer Polylinien-Ausgabe.',
        },
        microcapsule: {
          name: 'Microcapsule',
          description:
            'Instanz-Segmentierung für Mikrokapseln (runde Objekte) in der Hellfeld-Mikroskopie. Ein kompaktes U-Net, das aus Meta SAM 3 destilliert wurde, liefert eine saubere Kontur in voller Auflösung pro Kapsel und trennt sich berührende Kapseln mittels Watershed; am Bildrand abgeschnittene Kapseln werden von den Metriken (Fläche, Umfang, Kompaktheit) ausgeschlossen.',
        },
        neurite_soma: {
          name: 'Neurit / Soma (nnU-Net ResEnc-M)',
          description:
            'Semantische Zwei-Klassen-Segmentierung von Neuronen in der Fluoreszenzmikroskopie — Neurit (Fortsätze) und Soma (Zellkörper) — allein aus dem Tubulin-Kanal. nnU-Net v2 ResEnc-M, Ensemble aus 3 Folds mit Spiegel-TTA und clDice-Topologieterm für die Neurit-Klasse. Dice auf Holdout-Daten 0,832 Neurit / 0,915 Soma.',
        },
        neurite_soma_merged: {
          name: 'Neurit / Soma – nnU-Net (zusammengeführte Kanäle)',
          description:
            'Zweiklassige semantische Segmentierung von Neuronen — Neurit und Soma — für Fluoreszenzbilder, in denen die Zelle erst sichtbar wird, wenn mehrere Kanäle zusammengenommen werden. Sie haken die Kanäle vor dem Segmentieren an; jeder wird auf sein eigenes Rauschen normiert und sie werden zu einem Graustufenbild zusammengeführt, das ein 4-Fold-Ensemble aus nnU-Net v2 ResEnc-M segmentiert. Dice auf zurückgehaltenen Bildern 0,843 Neurit / 0,879 Soma. Bei schwacher Färbung findet es nur einen Teil der Neuriten und oft keine Somata, prüfen Sie solche Bilder daher im Editor.',
        },
        neurite_soma_classical: {
          name: 'Neurit / Soma – klassisch (zusammengeführte Kanäle)',
          description:
            'Klassische, trainingsfreie Segmentierung von Neuriten und Somata für Fluoreszenzbilder, in denen die Zelle erst sichtbar wird, wenn mehrere Kanäle zusammengenommen werden. Sie haken die Kanäle vor dem Segmentieren an; jeder wird auf sein eigenes Rauschen normiert, und sie werden zu einem Graustufenbild zusammengeführt. Neuriten stammen aus einem Meijering-Gratfilter, Somata aus einem Breiten- und Formtest. Läuft auf der CPU in etwa einer Sekunde pro Bild von 1024 × 1024. Schwache, diffuse Somata werden nur manchmal gefunden — prüfen Sie sie im Editor.',
        },
        medusa: {
          name: 'MEDUSA (filopodia)',
          description:
            'Segmentierung und Tracking von Filopodien (eingeschränkter Zugang)',
        },
      },
    },
    detectHoles: 'Löcher Erkennen',
    detectHolesDescription:
      'Erkennung von inneren Strukturen und Löchern in Zellen aktivieren',
    modelSelected: 'Modell erfolgreich ausgewählt',
    modelSettingsSaved: 'Modelleinstellungen erfolgreich gespeichert',
    modelSize: {
      small: 'Klein',
      medium: 'Mittel',
      large: 'Groß',
    },
    modelDescription: {
      hrnet:
        'Ausgewogenes Modell mit guter Geschwindigkeit und Qualität (E2E ~309ms, 4.9 Bilder/s)',
      cbam_resunet:
        'Präziseste Segmentierung mit Aufmerksamkeitsmechanismen (E2E ~482ms, 2.7 Bilder/s)',
      unet_spherohq:
        'Schnellstes Modell nach Optimierungen! Hervorragend für Echtzeitverarbeitung (E2E ~286ms, 5.5 Bilder/s)',
      spheroid_disintegration:
        'UNet++ / EfficientNet-B5-Modell mit 3 Klassen (Hintergrund / Korona / Kern) für zerfallende Sphäroide; sagt den dichten Kern direkt voraus, auf den sich der Anteil außerhalb des Kerns und der Zerfallsindex beziehen (30,7M Parameter)',
      segformer:
        'Transformer-basiertes SegFormer-B0-Modell, trainiert auf dem SpheroMix-Datensatz. Höchste Sphäroid-Genauigkeit der Plattform (93% IoU) bei gleichzeitig kleinstem und schnellstem Modell (~13 ms/Bild).',
      mamba_unet:
        'U-Net mit bidirektionalem Mamba (State-Space)-Bottleneck (90,75M Parameter). Beste Out-of-Distribution-Generalisierung der Plattform (HTS-Seg IoU 0,587) – für externe Labore, unbekannte Optik, behandelte Proben und ungewöhnliche Sphäroid-Morphologien.',
      sperm:
        'Spermienmorphologie-Modell mit Skelettextraktion zur Messung von Kopf, Mittelstück und Schwanz',
      sperm_2part:
        'Zweiteiliges Spermienmodell (Kopf + Schwanz, ohne Mittelstück). Gleiche Architektur wie Spermienmorphologie, feinabgestimmt auf Spermien, die nur als Kopf und Schwanz annotiert sind.',
      wound:
        'U-Net + MiT-B5 (SegFormer-Encoder) Modell für die Wundsegmentierung in Scratch-Assay-Mikroskopie. Eine binäre Wundregion pro Bild; ideal für Heilungsverlauf-Timelapses.',
      microtubule:
        'Instanz-Segmentierung für Mikrotubuli in der IRM-Mikroskopie. nnU-Net-ResEnc-M-Netz, krümmungsbegrenzter Instancer, native Polylinien-Ausgabe mit geometrischem frameübergreifendem Tracking.',
      microcapsule:
        'Kompaktes U-Net (destilliert aus Meta SAM 3) zur Instanz-Segmentierung von Mikrokapseln — Fläche, Umfang und Kompaktheit je Kapsel; am Bildrand abgeschnittene Kapseln werden von den Metriken ausgeschlossen.',
      neurite_soma:
        'nnU-Net v2 ResEnc-M (2D, Ensemble aus 3 Folds) zur Segmentierung von Neuriten und Somata in der Fluoreszenzmikroskopie. Liest den Tubulin-Kanal; Dice auf Holdout-Daten 0,832 Neurit / 0,915 Soma. Trainiert auf Leica-Konfokaldaten bei ~0,180 µm/px — Soma-Zahlen bei anderer Pixelgröße prüfen.',
      neurite_soma_merged:
        'nnU-Net v2 ResEnc-M (2D, 4-Fold-Ensemble) zur Segmentierung von Neuriten und Somata auf Fluoreszenzbildern, die aus mehreren Kanälen zusammengeführt werden: Sie haken die Kanäle an, jeder wird auf sein eigenes Hintergrundrauschen normiert und sie werden zu einem Graustufenbild zusammengeführt. Dice auf zurückgehaltenen Bildern 0,843 Neurit / 0,879 Soma, auf 15 von Hand korrigierten Bildern aus vier Wells bei etwa 0,18 µm/px. Bei schwacher Färbung findet es nur einen Teil der Neuriten und oft keine Somata, prüfen Sie solche Bilder daher im Editor.',
      neurite_soma_classical:
        'Klassische Segmentierung von Neuriten und Somata ohne neuronales Netz und ohne Gewichte (Meijering-Gratfilter plus Formregeln; nur CPU, etwa 1,3 s pro Bild von 1024 × 1024). Für Fluoreszenzbilder, in denen eine Zelle erst sichtbar wird, wenn mehrere Kanäle zusammengenommen werden: Sie haken die Kanäle an, jeder wird auf sein eigenes Hintergrundrauschen normiert, und sie werden zu einem Graustufenbild zusammengeführt. Schwache, diffuse Somata werden nur manchmal gefunden — prüfen Sie sie im Editor.',
      medusa:
        'Segmentierung und Tracking von Filopodien (eingeschränkter Zugang)',
    },
    dataUsageTitle: 'Datennutzung und Datenschutz',
    dataUsageDescription:
      'Kontrollieren Sie, wie Ihre Daten für maschinelles Lernen und Forschung verwendet werden',
    allowMLTraining: {
      label: 'ML-Modell-Training erlauben',
      description:
        'Erlauben Sie die Nutzung Ihrer Daten zum Training und zur Verbesserung unserer Segmentierungsmodelle',
    },
    consent: {
      privacyNotice:
        'Ihr Datenschutz ist uns wichtig. Diese Einstellungen steuern, wie Ihre hochgeladenen Bilder und Segmentierungsdaten zur Verbesserung unserer ML-Modelle verwendet werden können. Sie können diese Präferenzen jederzeit ändern.',
      dataUsageNote:
        'Daten von Benutzern, die sich abgemeldet haben, werden nicht in Trainingspipelines aufgenommen.',
      algorithmImprovement: {
        label: 'Algorithmus-Verbesserung',
        description:
          'Daten zur Verbesserung der Segmentierungsgenauigkeit und -geschwindigkeit verwenden',
      },
      featureDevelopment: {
        label: 'Funktionsentwicklung',
        description:
          'Helfen Sie bei der Entwicklung neuer Funktionen und Fähigkeiten',
      },
      lastUpdated: 'Zuletzt aktualisiert',
      savePreferences: 'Einwilligungspräferenzen speichern',
      savingPreferences: 'Speichere...',
    },
    cancel: 'Abbrechen',
    deleting: 'Lösche...',
    deleteAccount: 'Konto Löschen',
    accountDeleted: 'Konto erfolgreich gelöscht',
    deleteAccountError: 'Fehler beim Löschen des Kontos',
    deleteAccountDialog: {
      title: 'Konto löschen',
      description:
        'Diese Aktion kann nicht rückgängig gemacht werden. Dies wird Ihr Konto dauerhaft löschen und alle Ihre Daten von unseren Servern entfernen.',
      whatWillBeDeleted: 'Was wird gelöscht:',
      deleteItems: {
        account: 'Ihr Benutzerkonto und Profil',
        projects: 'Alle Ihre Projekte und Bilder',
        segmentation: 'Alle Segmentierungsdaten und Ergebnisse',
        settings: 'Kontoeinstellungen und Präferenzen',
      },
      confirmationLabel: 'Bitte tippen Sie {email} zur Bestätigung:',
      confirmationPlaceholder: '{email}',
      passwordLabel: 'Geben Sie Ihr Passwort ein:',
      wrongCredentials: 'E-Mail oder Passwort ist falsch',
    },
    fillAllFields: 'Bitte füllen Sie alle erforderlichen Felder aus',
    passwordsDoNotMatch: 'Passwörter stimmen nicht überein',
    passwordTooShort: 'Passwort muss mindestens 6 Zeichen lang sein',
    passwordChanged: 'Passwort erfolgreich geändert',
    passwordsMatch: 'Passwörter stimmen überein',
    changingPassword: 'Passwort wird geändert...',
    changePassword: 'Passwort Ändern',
    languageUpdated: 'Sprache erfolgreich aktualisiert',
    themeUpdated: 'Design erfolgreich aktualisiert',
    appearanceDescription: 'Passen Sie das Erscheinungsbild der Anwendung an',
    language: 'Sprache',
    languageDescription: 'Wählen Sie Ihre bevorzugte Sprache',
    theme: 'Design',
    themeDescription: 'Wählen Sie helles, dunkles oder System-Design',
    light: 'Hell',
    dark: 'Dunkel',
    system: 'System',
  },
  auth: {
    signIn: 'Anmelden',
    signUp: 'Registrieren',
    redirectingToDashboard: 'Weiterleitung zum Dashboard...',
    signOut: 'Abmelden',
    forgotPassword: 'Passwort vergessen?',
    resetPassword: 'Passwort zurücksetzen',
    dontHaveAccount: 'Sie haben kein Konto?',
    alreadyHaveAccount: 'Sie haben bereits ein Konto?',
    signInWith: 'Anmelden mit',
    signUpWith: 'Registrieren mit',
    orContinueWith: 'oder fortfahren mit',
    rememberMe: 'Angemeldet bleiben',
    emailRequired: 'E-Mail ist erforderlich',
    passwordRequired: 'Passwort ist erforderlich',
    invalidEmail: 'Ungültige E-Mail-Adresse',
    passwordTooShort: 'Passwort muss mindestens 6 Zeichen lang sein',
    passwordsDontMatch: 'Passwörter stimmen nicht überein',
    successfulSignIn: 'Erfolgreich angemeldet',
    successfulSignUp: 'Registrierung erfolgreich',
    verifyEmail: 'Bitte überprüfen Sie Ihre E-Mail, um Ihr Konto zu bestätigen',
    successfulSignOut: 'Erfolgreich abgemeldet',
    signOutFailed: 'Abmeldung fehlgeschlagen. Bitte erneut versuchen.',
    checkingAuthentication: 'Authentifizierung prüfen...',
    loadingAccount: 'Ihr Konto wird geladen...',
    processingRequest: 'Ihre Anfrage wird bearbeitet...',
    signInToAccount: 'Bei Ihrem Konto anmelden',
    accessPlatform: 'Zugang zur Mikroskopie-Segmentierungsplattform',
    emailAddress: 'E-Mail-Adresse',
    emailPlaceholder: 'sie@beispiel.com',
    password: 'Passwort',
    passwordPlaceholder: '••••••••',
    signingIn: 'Anmeldung läuft...',
    fillAllFields: 'Bitte füllen Sie alle Felder aus',
    signInSuccess: 'Erfolgreich angemeldet',
    signInFailed: 'Anmeldung fehlgeschlagen',
    registrationSuccess: 'Registrierung erfolgreich',
    registrationFailed: 'Registrierung fehlgeschlagen',
    logoutFailed: 'Abmeldung fehlgeschlagen',
    profileUpdateFailed: 'Profilaktualisierung fehlgeschlagen',
    welcomeMessage: 'Willkommen bei der Mikroskopie-Segmentierungsplattform',
    confirmationRequired:
      'Bestätigungstext ist erforderlich und muss Ihrer E-Mail-Adresse entsprechen',
    agreeToTerms: 'Durch die Anmeldung stimmen Sie unseren',
    termsOfService: 'Nutzungsbedingungen',
    and: 'und',
    privacyPolicy: 'Datenschutzrichtlinie',
    createAccount: 'Erstellen Sie Ihr Konto',
    signUpPlatform:
      'Registrieren Sie sich, um die Mikroskopie-Segmentierungsplattform zu nutzen',
    confirmPassword: 'Passwort bestätigen',
    passwordsMatch: 'Passwörter stimmen überein',
    passwordsDoNotMatch: 'Passwörter stimmen nicht überein',
    agreeToTermsCheckbox: 'Ich stimme den',
    mustAgreeToTerms:
      'Sie müssen den Allgemeinen Geschäftsbedingungen zustimmen',
    creatingAccount: 'Konto wird erstellt...',
    alreadyLoggedIn: 'Sie sind bereits angemeldet',
    alreadySignedUp: 'Sie sind bereits registriert und angemeldet.',
    goToDashboard: 'Zum Dashboard gehen',
    signUpFailed: 'Registrierung fehlgeschlagen',
    enterEmailForReset: 'E-Mail-Adresse für Passwort-Reset eingeben',
    sending: 'Senden...',
    sendNewPassword: 'Neues Passwort senden',
    emailSent: 'E-Mail gesendet',
    checkEmailForNewPassword:
      'Falls für diese Adresse ein Konto existiert, ist ein Link zum Zurücksetzen unterwegs in Ihr Postfach. Die Zustellung kann einige Minuten dauern.',
    resetPasswordEmailSent:
      'Falls für diese Adresse ein Konto existiert, wurde ein Link zum Zurücksetzen des Passworts gesendet',
    resetPasswordError: 'Fehler beim Zurücksetzen des Passworts',
    backToSignIn: 'Zurück zur Anmeldung',
    didntReceiveEmail: 'E-Mail nicht erhalten?',
    rememberPassword: 'Passwort wieder eingefallen?',
    redirectingToSignIn: 'Redirecting to sign-in...',
    tryAgain: 'Erneut versuchen',
    tokenMissing: 'Authentifizierungstoken fehlt',
    tokenExpired: 'Authentifizierungstoken abgelaufen',
    pleaseSignInAgain: 'Bitte melden Sie sich erneut an',
    enterNewPassword: 'Geben Sie Ihr neues Passwort ein',
    newPassword: 'Neues Passwort',
    confirmPasswordPlaceholder: 'Passwort bestätigen',
    passwordRequirements: 'Das Passwort muss mindestens 8 Zeichen lang sein',
    resettingPassword: 'Passwort wird zurückgesetzt...',
    passwordResetSuccess: 'Passwort erfolgreich zurückgesetzt',
    passwordResetSuccessMessage:
      'Ihr Passwort wurde erfolgreich zurückgesetzt. Sie können sich jetzt mit Ihrem neuen Passwort anmelden.',
    invalidResetToken: 'Ungültiger Zurücksetz-Link',
    invalidResetTokenMessage:
      'Dieser Passwort-Zurücksetz-Link ist ungültig oder abgelaufen. Bitte fordern Sie ein neues Zurücksetzen an.',
    requestNewReset: 'Neues Zurücksetzen anfordern',
  },
  profile: {
    title: 'Profil',
    about: 'Über',
    activity: 'Aktivität',
    projects: 'Projekte',
    papers: 'Artikel',
    analyses: 'Analysen',
    recentProjects: 'Aktuelle Projekte',
    recentAnalyses: 'Aktuelle Analysen',
    accountDetails: 'Kontodetails',
    accountType: 'Kontotyp',
    joinDate: 'Beitrittsdatum',
    lastActive: 'Zuletzt aktiv',
    projectsCreated: 'Erstellte Projekte',
    imagesUploaded: 'Hochgeladene Bilder',
    segmentationsCompleted: 'Abgeschlossene Segmentierungen',
    editProfile: 'Profil bearbeiten',
    joined: 'Beigetreten',
    copyApiKey: 'API-Schlüssel kopieren',
    collaborators: 'Mitarbeiter',
    noCollaborators: 'Keine Mitarbeiter',
    connectedAccounts: 'Verbundene Konten',
    connect: 'Verbinden',
    recentActivity: 'Aktuelle Aktivität',
    noRecentActivity: 'Keine aktuelle Aktivität',
    statistics: 'Statistiken',
    totalImagesProcessed: 'Verarbeitete Bilder gesamt',
    recentPublications: 'Aktuelle Veröffentlichungen',
    viewAll: 'Alle anzeigen',
    noPublications: 'Noch keine Veröffentlichungen',
    today: 'heute',
    yesterday: 'gestern',
    daysAgo: 'Tage her',
    completionRate: 'Abschlussrate',
    createdProject: 'Projekt erstellt',
    completedSegmentation: 'Segmentierung abgeschlossen für',
    uploadedImage: 'Bild hochgeladen',
    avatar: {
      uploadButton: 'Avatar hochladen',
      selectFile: 'Avatar-Bild auswählen',
      cropTitle: 'Avatar zuschneiden',
      cropDescription:
        'Schneiden Sie Ihr Avatar-Bild für die perfekte Darstellung zu',
      zoomLevel: 'Zoomstufe',
      cropInstructions:
        'Ziehen zum Verschieben, Schieberegler zum Zoomen verwenden',
      applyChanges: 'Änderungen übernehmen',
      processing: 'Verarbeitung läuft...',
      invalidFileType: 'Ungültiger Dateityp. Bitte wählen Sie eine Bilddatei.',
      fileTooLarge: 'Datei zu groß. Maximale Größe ist 5MB.',
      cropError:
        'Fehler beim Verarbeiten des Bildes. Bitte versuchen Sie es erneut.',
      uploadSuccess: 'Avatar erfolgreich hochgeladen',
      uploadError:
        'Fehler beim Hochladen des Avatars. Bitte versuchen Sie es erneut.',
    },
  },
  segmentation: {
    // Neurite-only editor controls.
    neurite: {
      setAsSoma: 'Als Soma festlegen',
      setAsNeurite: 'Als Neurit festlegen',
      assignDone: '{{assigned}} Neuriten zugeordnet, {{unassigned}} nicht',
      assignFailed: 'Die Neuriten konnten nicht zugeordnet werden',
      somaLabel: 'Soma {{n}}',
      assign: 'Neuriten Zellen zuordnen',
      assignHint:
        'Läuft auf den Polygonen im aktuellen Zustand, Korrekturen werden also berücksichtigt.',
      color: {
        label: 'Farbe:',
        byClass: 'Klasse',
        byCell: 'Zelle',
      },
      unassignedCount: '{{count}} Neurit konnte keiner Zelle zugeordnet werden',
      unassignedCount_other:
        '{{count}} Neuriten konnten keiner Zelle zugeordnet werden',
    },

    selection: {
      selectAll: 'Alle auswählen',
      deselectAll: 'Auswahl aufheben',
      selected: '{{count}} ausgewählt',
    },
    resizeSidebar: 'Panelbreite ändern',
    // Shown when the server refuses a save as built on a stale read
    // (409 SEGMENTATION_STALE); see StaleSaveDialog.
    staleSave: {
      title: 'Dieses Bild wurde auf dem Server geändert',
      body: 'Es wurde nach dem Öffnen aktualisiert – zum Beispiel ist ein Tracking-Lauf abgeschlossen oder jemand anderes hat es gespeichert. Ihre ungespeicherten Änderungen beruhen auf der vorherigen Version und können nicht über die neue gespeichert werden. Laden Sie das Bild neu, um mit dem aktuellen Stand fortzufahren; Ihre ungespeicherten Änderungen an diesem Bild werden verworfen.',
      reload: 'Bild neu laden',
      keepEditing: 'Weiter bearbeiten',
      leftBehind:
        'Eine Änderung an einem Bild, das Sie bereits verlassen hatten, wurde abgelehnt: Das Bild wurde inzwischen auf dem Server geändert, daher wurde die Änderung nicht gespeichert.',
      reloadedSince:
        'Eine Änderung wurde abgelehnt, weil sich dieses Bild auf dem Server geändert hatte. Es wurde inzwischen neu geladen; bitte nehmen Sie die Änderung erneut vor.',
    },
    propagateToImages: {
      title: 'Auf andere Bilder übertragen: {{count}} Mikrotubuli',
      description:
        'Die gewählten Bilder erhalten eine Kopie an denselben Koordinaten, zusätzlich zu dem, was sie bereits enthalten; eine frühere Kopie desselben Mikrotubulus wird ersetzt, das Original nie. Nur für Bilder desselben Feldes verwenden, die räumlich ausgerichtet (registriert) sind; die Anwendung richtet sie nicht aus. Ein Video erhält die Kopie auf jedem Frame. Dies kann nicht rückgängig gemacht werden.',
      empty: 'Dieses Projekt enthält keine weiteren Bilder.',
      chosen: '{{count}} von {{total}} gewählt',
      selectAll: 'Alle auswählen',
      selectNone: 'Auswahl aufheben',
      otherSize: 'andere Größe',
      busy: 'wird segmentiert',
      segmented: 'bereits segmentiert',
      frames: '{{count}} Frames',
      confirm: 'Auf {{count}} Bild(er) übertragen',
      failed: 'Übertragung auf andere Bilder fehlgeschlagen',
      partial:
        '{{done}} von {{total}} Bildern enthalten die Mikrotubuli jetzt. Nicht oder nicht vollständig: {{names}}',
      origin: 'Unverändert, weil die Mikrotubuli von dort stammen: {{names}}',
      noChange:
        'Nichts zu ändern – die gewählten Bilder haben diese Formen bereits',
      success: 'Auf {{count}} Bild(er) übertragen',
    },
    trackOps: {
      propagateSelectedSuccess:
        'In die folgenden Frames übertragene Mikrotubuli: {{count}}',
      propagateSelectedPartial: '{{done}} von {{total}} Mikrotubuli übertragen',
      deleteSelectedPartial: '{{done}} von {{total}} Mikrotubuli gelöscht',
      propagateSuccess: 'Mikrotubulus in {{count}} folgende Frames übertragen',
      propagateFailed: 'Übertragung des Mikrotubulus fehlgeschlagen',
      propagateSelectedFailed:
        'Übertragung der ausgewählten Mikrotubuli fehlgeschlagen',
      propagateNoChange:
        'Nichts zu ändern – die folgenden Frames haben diese Form bereits',
      propagateSelectedNoChange:
        'Nichts zu ändern – die folgenden Frames haben diese Formen bereits',
      deleteTrackSuccess: 'Track aus {{count}} Frames entfernt',
      deleteTrackFailed: 'Löschen des Tracks fehlgeschlagen',
      deleteManyFrameSuccess:
        '{{count}} Mikrotubuli aus diesem Frame entfernt; die restlichen Tracks bleiben erhalten',
      deleteManyTrackSuccess:
        '{{count}} Mikrotubuli aus allen Frames des Videos entfernt',
      deleteFrameSuccess:
        'Mikrotubulus aus diesem Frame entfernt; der restliche Track bleibt erhalten',
      deleteFrameFailed:
        'Entfernen des Mikrotubulus aus diesem Frame fehlgeschlagen',
      deleteScopeUnavailable:
        'Das Video wird noch geladen — versuchen Sie es gleich noch einmal',
    },
    channelPicker: {
      title: 'Kanal zur Segmentierung auswählen',
      description:
        'Dieses Projekt enthält Videoframes mit mehreren Kanälen. Wählen Sie den zu segmentierenden Kanal.',
      confirm: 'Segmentieren',
      titleMerge: 'Kanäle zum Zusammenführen und Segmentieren auswählen',
      descriptionMerge:
        'Haken Sie einen oder mehrere Kanäle an. Sie werden zu einem Graustufenbild zusammengeführt, und das Modell segmentiert dieses Bild. Die Intensität wird beim Export weiterhin auf jedem Kanal einzeln gemessen.',
    },
    mode: {
      view: 'Anzeigen und navigieren',
      edit: 'Bearbeiten',
      editVertices: 'Eckpunkte bearbeiten',
      moveShape: 'Form verschieben',
      addPoints: 'Punkte hinzufügen',
      create: 'Erstellen',
      createPolygon: 'Polygon erstellen',
      createPolyline: 'Polylinie erstellen',
      slice: 'Schneiden',
      delete: 'Löschen',
      deletePolygon: 'Polygon löschen',
      erasePolyline: 'Radierer',
      assignNeurite: 'Soma zuordnen',
      unknown: 'Unbekannt',
    },
    modeDescription: {
      view: 'Navigieren und Polygone auswählen',
      edit: 'Eckpunkte bewegen und modifizieren',
      addPoints: 'Punkte zwischen Eckpunkten hinzufügen',
      create: 'Neue Polygone erstellen',
      createPolyline:
        'Klicken zum Setzen von Punkten, Doppelklick zum Abschließen der Polylinie',
      slice: 'Polygone mit einer Linie teilen',
      delete: 'Polygone entfernen',
    },
    toolbar: {
      mode: 'Modus',
      keyboard: 'Taste: {{key}}',
      requiresSelection: 'Erfordert Polygon-Auswahl',
      requiresPolygonSelection: 'Erfordert Polygon-Auswahl',
      resegment: 'Frame neu segmentieren',
      resegmentTooltipModel: 'Modell: {{model}} · {{threshold}}',
      resegmentSuccess: 'Frame neu segmentiert',
      resegmentFailed: 'Neusegmentierung fehlgeschlagen',
      resegmentConfirmTitle: 'Vorhandene Polygone ersetzen?',
      resegmentConfirmDescription:
        'Das Ausführen des Modells überschreibt die aktuelle Segmentierung. Manuelle Bearbeitungen der Polygone in diesem Frame gehen verloren.',
      select: 'Auswählen',
      undoTooltip: 'Rückgängig (Strg+Z)',
      eraserRadius: 'Radierer-Radius',
      eraserRadiusHint:
        'Radius des Radierers in Bildpixeln. [ und ] ändern ihn ebenfalls.',
      undo: 'Rückgängig',
      redoTooltip: 'Wiederholen (Strg+Y)',
      redo: 'Wiederholen',
      zoomInTooltip: 'Vergrößern (+)',
      zoomIn: 'Vergrößern',
      zoomOutTooltip: 'Verkleinern (-)',
      zoomOut: 'Verkleinern',
      resetViewTooltip: 'Ansicht zurücksetzen (R)',
      resetView: 'Zurücksetzen',
      leaveConfirmTitle: 'Änderungen vor dem Verlassen speichern?',
      leaveConfirmDescription:
        'Dieses Bild hat nicht gespeicherte Änderungen. Wenn Sie ohne Speichern gehen, gehen sie verloren.',
      saveAndLeave: 'Speichern und verlassen',
      leaveWithoutSaving: 'Ohne Speichern verlassen',
      saveBeforeLeaveFailed:
        'Speichern fehlgeschlagen. Ihre Änderungen sind noch da — versuchen Sie es erneut oder verlassen Sie die Seite ohne Speichern.',
      unsavedChanges: 'Nicht gespeicherte Änderungen',
      saving: 'Speichern...',
      save: 'Speichern',
      keyboardShortcuts:
        'V: Anzeigen • E: Bearbeiten • M: Verschieben • A: Hinzufügen • N: Neu • S: Schneiden • D: Löschen',
      nothingToSave: 'Alle Änderungen gespeichert',
      sharedAcrossFrames:
        'Gespeichert und mit den übrigen Frames geteilt ({{count}})',
      sharedElsewhereReload:
        'Ein Speichern in einem anderen Frame hat auch diesen geändert. Ihre ungespeicherten Änderungen blieben erhalten — laden Sie den Frame neu, um die Änderung zu sehen.',
    },
    status: {
      polygons: 'Polygone',
      vertices: 'Eckpunkte',
      visible: 'sichtbar',
      hidden: 'versteckt',
      selected: 'ausgewählt',
      saved: 'Gespeichert',
      unsaved: 'Nicht gespeichert',
      noPolygons: 'Keine Polygone',
      startCreating: 'Beginnen Sie mit der Erstellung eines Polygons',
      polygonList: 'Polygon-Liste',
      external: 'External',
      internal: 'Internal',
      polyline: 'Polylinie',
    },
    // Object classes of the neurite/soma model. Deliberately NOT under
    // `sperm.part` — different model, different vocabulary.
    partClass: {
      neurite: 'Neurit',
      soma: 'Soma',
    },
    shortcuts: {
      buttonText: 'Tastenkürzel',
      title: 'Tastenkürzel',
      dialogTitle: 'Tastenkürzel',
      footerNote:
        'Diese Tastenkürzel funktionieren im Segmentierungseditor für schnelleres und bequemeres Arbeiten.',

      // Categories
      categories: {
        modes: 'Bearbeitungsmodi',
        actions: 'Aktionen',
        view: 'Ansichtssteuerungen',
        navigation: 'Navigation',
      },

      // Mode shortcuts
      viewMode: 'Ansichtsmodus',
      editVertices: 'Eckpunkte bearbeiten-Modus',
      addPoints: 'Punkte hinzufügen-Modus',
      moveShape: 'Form-Verschieben-Modus',
      createPolygon: 'Neues Polygon erstellen',
      sliceMode: 'Schnitt-Modus',
      deleteMode: 'Lösch-Modus',
      eraserMode: 'Radierer (Mikrotubuli)',
      eraserRadius: 'Radierer-Radius: kleiner / größer',

      // Action shortcuts
      save: 'Speichern',
      undo: 'Rückgängig',
      redo: 'Wiederholen',
      deleteSelected: 'Ausgewähltes Polygon löschen',
      finishShape: 'Aktuelle Form abschließen',

      // View shortcuts
      zoom: 'Vergrößern/Verkleinern',
      resetView: 'Ansicht zurücksetzen',
      fitToScreen: 'An Bildschirm anpassen',

      // Navigation shortcuts
      cycleModes: 'Modi durchschalten',
      cycleModesReverse: 'Modi durchschalten (rückwärts)',
      cancel: 'Aktuelle Operation abbrechen',
      showHelp: 'Diese Hilfe anzeigen',

      // Conditions
      requiresSelection: 'Erfordert Polygon-Auswahl',

      // Legacy keys (kept for backward compatibility)
      v: 'Ansichtsmodus',
      e: 'Eckpunkte bearbeiten-Modus',
      a: 'Punkte hinzufügen-Modus',
      n: 'Neues Polygon erstellen',
      s: 'Schnitt-Modus',
      d: 'Lösch-Modus',
      shift: 'Halten für automatisches Hinzufügen von Punkten',
      ctrlZ: 'Rückgängig',
      ctrlY: 'Wiederholen',
      delete: 'Ausgewähltes Polygon löschen',
      esc: 'Aktuelle Operation abbrechen',
      plus: 'Vergrößern',
      minus: 'Verkleinern',
      r: 'Ansicht zurücksetzen',
    },
    tips: {
      header: 'Tipps:',
      edit: {
        createPoint: 'Klicken, um einen neuen Punkt zu erstellen',
        holdShift:
          'Shift halten, um automatisch eine Punktsequenz zu erstellen',
        closePolygon: 'Polygon durch Klicken auf den ersten Punkt schließen',
      },
      slice: {
        startSlice: 'Klicken, um den Schnitt zu beginnen',
        endSlice: 'Nochmals klicken, um den Schnitt zu beenden',
        cancelSlice: 'Esc bricht den Schnitt ab',
      },
      addPoints: {
        hoverLine: 'Cursor über die Polygonlinie bewegen',
        clickAdd: 'Klicken, um Punkt zum ausgewählten Polygon hinzuzufügen',
        escCancel: 'Esc beendet den Hinzufüge-Modus',
      },
    },
    helpTips: {
      editMode: [
        'Klicken, um einen neuen Punkt zu erstellen',
        'Shift halten, um automatisch eine Punktsequenz zu erstellen',
        'Polygon durch Klicken auf den ersten Punkt schließen',
      ],
      slicingMode: [
        'Klicken, um den Schnitt zu beginnen',
        'Nochmals klicken, um den Schnitt zu beenden',
        'Esc bricht den Schnitt ab',
      ],
      pointAddingMode: [
        'Cursor über die Polygonlinie bewegen',
        'Klicken, um Punkt zum ausgewählten Polygon hinzuzufügen',
        'Esc verlässt den Hinzufüge-Modus',
      ],
    },
    loading: 'Segmentierung wird geladen...',
    noPolygons: 'Keine Polygone gefunden',
    polygonNotFound: 'Polygon nicht gefunden',
    invalidSlice: 'Ungültige Schnitt-Operation',
    sliceSuccess: 'Polygon erfolgreich geschnitten',
    sliceFailed: 'Polygon-Schnitt fehlgeschlagen',
    instructions: {
      slice: {
        selectPolygon:
          '1. Klicken Sie auf ein Polygon, um es zum Schneiden auszuwählen',
        placeFirstPoint:
          '2. Klicken Sie, um den ersten Schnittpunkt zu platzieren',
        placeSecondPoint:
          '3. Klicken Sie, um den zweiten Schnittpunkt zu platzieren und den Schnitt durchzuführen',
        cancel: 'Drücken Sie ESC zum Abbrechen',
      },
      create: {
        startPolygon:
          '1. Klicken Sie, um mit der Polygon-Erstellung zu beginnen',
        continuePoints:
          '2. Klicken Sie weiter, um mehr Punkte hinzuzufügen (mindestens 3 benötigt)',
        finishPolygon:
          '3. Fügen Sie weiter Punkte hinzu oder klicken Sie nahe dem ersten Punkt, um das Polygon zu schließen',
        holdShift: 'SHIFT halten für automatisches Hinzufügen von Punkten',
        cancel: 'Drücken Sie ESC zum Abbrechen',
      },
      createPolyline: {
        start: 'Klicken Sie, um den ersten Punkt des Mikrotubulus zu setzen',
        finish: 'Mit Enter oder Doppelklick abschließen',
        holdShift: 'SHIFT halten, um Punkte automatisch hinzuzufügen',
        cancel: 'ESC zum Abbrechen drücken',
      },
      addPoints: {
        clickVertex:
          'Klicken Sie auf einen beliebigen Eckpunkt, um mit dem Hinzufügen von Punkten zu beginnen',
        clickVertexMt:
          'Klicken Sie auf ein Mikrotubulus-Ende, um es zu verlängern',
        addPointsMt:
          'Klicken zum Hinzufügen von Punkten, dann Enter oder Doppelklick zum Abschließen',
        addPoints:
          'Klicken Sie, um Punkte hinzuzufügen, dann klicken Sie auf einen anderen Eckpunkt zum Abschließen. Klicken Sie direkt auf einen anderen Eckpunkt ohne Punkte hinzuzufügen, um alle Punkte dazwischen zu entfernen.',
        holdShift: 'SHIFT halten für automatisches Hinzufügen von Punkten',
        cancel: 'Drücken Sie ESC zum Abbrechen',
        joinHint:
          'Klicke auf den Endpunkt einer anderen Polylinie, um sie zu verbinden — die Labels müssen übereinstimmen, außer eine Seite hat keines',
      },
      editVertices: {
        selectPolygon:
          'Klicken Sie auf ein Polygon, um es zur Bearbeitung auszuwählen',
        dragVertices: 'Klicken und ziehen Sie Eckpunkte, um sie zu bewegen',
        addPoints:
          'SHIFT halten und auf einen Eckpunkt klicken, um Punkte hinzuzufügen',
        deleteVertex: 'Doppelklick auf einen Eckpunkt, um ihn zu löschen',
      },
      moveShape: {
        dragShape: 'Klicken und ziehen Sie eine Form, um sie zu verschieben',
        rigid:
          'Die gesamte Form bewegt sich — die Eckpunkte behalten ihre Lage zueinander',
      },
      erasePolyline: {
        dragToErase:
          'Über Mikrotubuli ziehen – der Teil unter dem Radierer wird entfernt; wird die Mitte radiert, teilt sich ein Mikrotubulus in zwei',
        radius: 'Radius: der Schieberegler in der oberen Leiste oder [ und ]',
        escCancels: 'Esc bricht den Strich ab',
      },
      deletePolygon: {
        scribbleToDelete:
          'Klicken oder zeichnen Sie über Formen – alles, was der Strich berührt, wird beim Loslassen gelöscht',
        escCancelsScribble: 'Esc bricht den Strich ab',
      },
      view: {
        selectPolygon: 'Klicken Sie auf ein Polygon, um es auszuwählen',
        navigation: 'Ziehen zum Schwenken • Scrollen zum Zoomen',
      },
      assignNeurite: {
        pickNeurite: 'Klicke einen Neuriten an, um ihn auszuwählen',
        clickSomas: 'Dann klicke jedes zugehörige Soma an',
        clickAgainRemoves:
          'Erneuter Klick auf ein zugeordnetes Soma entfernt es',
      },
      modes: {
        assignNeurite: 'Neuriten zuordnen',
        slice: 'Schnitt-Modus',
        create: 'Polygon-Erstellungs-Modus',
        createPolyline: 'Mikrotubulus-Erstellmodus',
        addPoints: 'Punkte-Hinzufüge-Modus',
        editVertices: 'Eckpunkt-Bearbeitungs-Modus',
        moveShape: 'Verschiebe-Modus',
        deletePolygon: 'Polygon-Lösch-Modus',
        erasePolyline: 'Radierer-Modus',
        view: 'Ansichts-Modus',
      },
      shiftIndicator: '⚡ SHIFT: Automatisches Hinzufügen von Punkten',
    },
  },
  status: {
    segmented: 'Segmentiert',
    processing: 'Verarbeitung',
    queued: 'In Warteschlange',
    failed: 'Fehlgeschlagen',
    no_segmentation: 'Keine Segmentierung',
    disconnected: 'Vom Server getrennt',
    error: 'ML-Service-Fehler',
    ready: 'Bereit für Segmentierung',
    online: 'Online',
    offline: 'Offline',
    noPolygons: 'Keine Polygone',
  },
  queue: {
    title: 'Segmentierungs-Warteschlange',
    connected: 'Verbunden',
    disconnected: 'Getrennt',
    waiting: 'wartend',
    processing: 'verarbeitend',
    totalProgress: 'Gesamtfortschritt',
    images: 'Bilder',
    loadingStats: 'Statistiken werden geladen...',
    connectingMessage:
      'Verbindung zum Server... Echtzeit-Updates werden bald verfügbar sein.',
    emptyMessage:
      'Keine Bilder in der Warteschlange. Laden Sie Bilder hoch und fügen Sie sie zur Segmentierung hinzu.',
    addingToQueue: 'Zur Warteschlange hinzufügen...',
    resegmentSelected: 'Ausgewählte re-segmentieren ({{count}})',
    segmentSelected: 'Ausgewählte segmentieren',
    segmentSelectedWithCount: 'Ausgewählte segmentieren ({{count}})',
    selectNothingTooltip: 'Bilder zum Segmentieren auswählen',
    segmentMixed:
      'Segmentiere {{new}} + Re-segmentiere {{resegment}} ({{total}} gesamt)',
    segmentTooltip:
      '{{new}} neue Bilder werden segmentiert, {{resegment}} ausgewählte Bilder werden re-segmentiert',
    cancelSegmentation: 'Segmentierung Abbrechen',
    segmentationCancelled: '{{count}} Segmentierung abgebrochen',
    segmentationCancelled_other: '{{count}} Segmentierungen abgebrochen',
    cancelFailed: 'Segmentierung konnte nicht abgebrochen werden',
    // Cancel All functionality
    cancelAll: 'Alle Abbrechen',
    cancelAllTooltip: 'Alle {{count}} Segmentierungsaufgabe(n) abbrechen',
    confirmCancelAll: 'Alle Segmentierungen Abbrechen?',
    confirmCancelAllDescription:
      'Sie sind dabei, {{count}} Segmentierungsaufgabe(n) in allen Ihren Projekten abzubrechen.',
    processingTasks: '{{count}} Aufgabe(n) werden derzeit verarbeitet',
    queuedTasks: '{{count}} Aufgabe(n) in der Warteschlange',
    cancelAllWarning:
      'Diese Aktion kann nicht rückgängig gemacht werden. Abgebrochene Aufgaben müssen erneut übermittelt werden.',
    confirmCancelAllButton: 'Ja, {{count}} Aufgabe(n) Abbrechen',
    cancellingAllSegmentations: 'Alle Segmentierungen werden abgebrochen...',
    allSegmentationsCancelled:
      '{{count}} Segmentierung(en) erfolgreich abgebrochen',
    affectedProjects: '{{count}} Projekt(e) betroffen',
    cancelAllFailed: 'Fehler beim Abbrechen der Segmentierungen',
    cancelAllError: 'Fehler beim Abbrechen der Segmentierungen',
    cancelling: 'Wird abgebrochen...',
    processingSlots: 'Verarbeitungsslots',
    parallel: 'parallel',
    users: 'Benutzer',
    active: 'aktiv',
    you: 'Sie',
    yourSlot: 'Ihr Slot: #{{slot}}',
    concurrentUsers: 'Auch in Verarbeitung: {{users}}',
    availableSlots: '{{count}} Slot verfügbar',
    availableSlots_other: '{{count}} Slots verfügbar',
    yourPosition: 'Ihre Position',
    estimatedWait: 'Gesch. Wartezeit',
    allSlotsActive:
      'Alle Verarbeitungsslots sind aktiv – maximale parallele Verarbeitungskapazität erreicht',
    slotAvailable:
      'Verarbeitungsslot verfügbar! Position #{{position}} (~{{waitTime}} Min. Wartezeit)',
  },
  toast: {
    error: 'Ein Fehler ist aufgetreten',
    success: 'Operation erfolgreich',
    info: 'Information',
    warning: 'Warnung',
    loading: 'Lädt...',
    failedToUpdate:
      'Aktualisierung der Daten fehlgeschlagen. Bitte erneut versuchen.',
    fillAllFields: 'Bitte füllen Sie alle Felder aus',
    operationFailed: 'Operation fehlgeschlagen. Bitte erneut versuchen.',
    unexpectedError: 'Unerwarteter Fehler',
    somethingWentWrong:
      'Etwas ist schiefgelaufen. Bitte versuchen Sie es später erneut.',
    somethingWentWrongPage:
      'Beim Laden dieser Seite ist ein Fehler aufgetreten.',
    returnToHome: 'Zurück zur Startseite',
    operationCompleted: 'Operation erfolgreich abgeschlossen',
    dataSaved: 'Daten erfolgreich gespeichert',
    dataUpdated: 'Daten erfolgreich aktualisiert',
    reconnecting: 'Verbinde erneut mit Server...',
    reconnected: 'Verbindung zum Server wiederhergestellt',
    connectionFailed: 'Wiederherstellung der Serververbindung fehlgeschlagen',
    segmentationRequested: 'Segmentierungsanfrage übermittelt',
    segmentationCompleted: 'Bildsegmentierung abgeschlossen',
    segmentationFailed: 'Segmentierung fehlgeschlagen',
    segmentationResultFailed:
      'Abrufen des Segmentierungsergebnisses fehlgeschlagen',
    segmentationStatusFailed:
      'Überprüfung des Segmentierungsstatus fehlgeschlagen',
    exportCompleted: 'Export erfolgreich abgeschlossen!',
    exportFailed: 'Export fehlgeschlagen. Bitte erneut versuchen.',
    project: {
      created: 'Projekt erfolgreich erstellt',
      createFailed: 'Projekt konnte nicht erstellt werden',
      deleted: 'Projekt erfolgreich gelöscht',
      deleteFailed: 'Projekt konnte nicht gelöscht werden',
      urlCopied: 'Projekt-URL in die Zwischenablage kopiert',
      unshared: 'Projekt aus Geteilten entfernt',
      notFound: 'Projekt nicht gefunden',
      invalidResponse: 'Serverantwort war ungültig',
      readyForImages: 'ist bereit für Bilder',
      createdAtRootInstead: 'Projekt auf der obersten Ebene erstellt',
      moveToFolderFailed:
        'Es konnte nicht im aktuellen Ordner abgelegt werden — verschiebe es dort manuell.',
      selected: '{{count}} Bild ausgewählt',
      selected_other: '{{count}} Bilder ausgewählt',
      deleteSelected: 'Ausgewählte löschen',
    },
    profile: {
      consentUpdated: 'Einverständniseinstellungen erfolgreich aktualisiert',
      loadFailed: 'Laden der Profildaten fehlgeschlagen',
    },
    upload: {
      failed: 'Aktualisierung der Bilder nach Upload fehlgeschlagen',
      cancelUpload: 'Upload abbrechen',
      uploadCancelled: 'Upload abgebrochen',
      uploadCancelledSuccess: 'Upload erfolgreich abgebrochen',
      redirectingToGallery: 'Weiterleitung zur Bildergalerie...',
    },
    segmentation: {
      saved: 'Segmentierung erfolgreich gespeichert',
      failed: 'Segmentierung fehlgeschlagen',
      deleted: 'Polygon gelöscht',
      deletedCount: '{{count}} Objekte gelöscht',
      cannotDeleteVertex:
        'Kann Scheitelpunkt nicht löschen - Polygon benötigt mindestens 3 Punkte',
      vertexDeleted: 'Scheitelpunkt erfolgreich gelöscht',
      joinClassMismatch:
        'Diese Polylinien haben unterschiedliche Labels und können nicht verbunden werden',
      started: 'Segmentierung hat begonnen',
      completed: 'Segmentierung erfolgreich abgeschlossen',
      completedWithCount:
        'Segmentierung abgeschlossen! {{count}} Objekte gefunden',
      batchStarted: 'Segmentierung gestartet für {{count}} Bilder',
      batchCompleted:
        '✅ {{count}} Bilder erfolgreich segmentiert ({{duration}}s)',
      batchCompletedWithErrors:
        '⚠️ Batch abgeschlossen: {{successful}} erfolgreich, {{failed}} fehlgeschlagen ({{duration}}s)',
      noPolygons: 'Keine Segmentierungspolygone erkannt',
      reloadFailed:
        'Laden der Segmentierungsergebnisse fehlgeschlagen. Bitte Seite aktualisieren.',
      autosaveFailed:
        'Automatisches Speichern fehlgeschlagen - Änderungen können verloren gehen',
    },
    // Multi-channel canvas actions
    multiChannel: {
      allChannelsFailed: 'Bildkanäle konnten nicht geladen werden',
      someChannelsFailed: 'Einige Bildkanäle konnten nicht geladen werden',
    },
  },
  project: {
    // Segmentation-model picker, beside the project-type pill.
    changeSegmentationModel: 'Segmentierungsmodell ändern',
    modelChoiceForType: 'Für diesen Projekttyp verfügbare Modelle',
    modelOnlyOptionForType: 'Das einzige Modell für diesen Projekttyp',
    modelUpdated: 'Segmentierungsmodell aktualisiert',
    modelUpdateFailed: 'Segmentierungsmodell konnte nicht geändert werden',
    selected: '{{count}} Bild ausgewählt',
    selected_other: '{{count}} Bilder ausgewählt',
    deleteSelected: 'Ausgewählte löschen',
    deleteAnnotations: 'Anmerkungen löschen',
    addChannel: 'Kanal hinzufügen',
    manageChannels: 'Kanäle verwalten',
    removeChannel: 'Kanal entfernen',
    removeChannelDescription:
      'Entfernt den Kanal aus den {{frames}} ausgewählten Einzelbildern. Die Bilder je Einzelbild werden gelöscht; bei einem nach dem Upload hinzugefügten Kanal sind sie die einzige Kopie.',
    removeChannelPick: 'Zu entfernender Kanal',
    removeChannelSegSourceWarning:
      'Dies ist die Segmentierungsquelle. Ohne sie wird das Video nie segmentiert, und nichts sonst in der App weist darauf hin.',
    removeChannelTypeToConfirm: 'Zum Bestätigen {{channel}} eingeben',
    removeChannelSuccess: '{{channel}} aus {{frames}} Einzelbild(ern) entfernt',
    removeChannelNoop: 'Keines der ausgewählten Einzelbilder hatte {{channel}}',
    removeChannelSegSourceCleared:
      'Das Video hat keine Segmentierungsquelle mehr — legen Sie eine fest, bevor Sie erneut segmentieren.',
    removeChannelFailed: 'Kanal konnte nicht entfernt werden',
    addChannelSuccess: 'Kanal {{channels}} zu {{frames}} Bild(ern) hinzugefügt',
    addChannelAlignWarning:
      'Ausrichtung bei {{failed}} von {{frames}} Bild(ern) fehlgeschlagen — nur {{shifted}} wurden registriert. Die Kanäle konnten nicht korreliert werden (keine gemeinsame Struktur); die Bilder wurden unverschoben hinzugefügt.',
    addChannelAlignWarningImplausible:
      'Ausrichtung bei {{failed}} von {{frames}} Bild(ern) fehlgeschlagen — nur {{shifted}} wurden registriert. Ein deutlicher Versatz wurde gefunden, war aber zu groß, um plausibel zu sein, und wurde verworfen; die Bilder wurden unverschoben hinzugefügt. Prüfen Sie, ob der hinzugefügte Kanal aus demselben Sichtfeld stammt und gegenüber dem Zielvideo nicht beschnitten oder verschoben ist.',
    addChannelAlignWarningShape:
      'Ausrichtung bei {{failed}} von {{frames}} Bild(ern) fehlgeschlagen — nur {{shifted}} wurden registriert. Der hinzugefügte Kanal und die Zielbilder haben unterschiedliche Pixelmaße und konnten daher nicht ausgerichtet werden; die Bilder wurden unverschoben hinzugefügt.',
    addChannelFailed: 'Kanal konnte nicht hinzugefügt werden',
    addChannelDialog: {
      title: 'Kanal hinzufügen',
      description:
        'Fügen Sie den ausgewählten Bildern einen zusätzlichen Kanal hinzu, indem Sie ein Video/Stapel mit gleicher Bildanzahl oder ein einzelnes Bild hochladen, das auf jedes ausgewählte Bild angewendet wird.',
      selectionSummary:
        '{{frames}} Bild(er) in {{videos}} Video(s) ausgewählt.',
      sourceLabel: 'Quelldatei (Video / Stapel / Bild)',
      dropPrompt: 'Datei hierher ziehen und ablegen oder klicken zum Auswählen',
      dropInvalidType: 'Nicht unterstützter Dateityp.',
      dropTooManyFiles: 'Es kann nur eine Datei auf einmal hinzugefügt werden.',
      removeFile: 'Datei entfernen',
      imageHint: 'Einzelnes Bild → wird auf jedes ausgewählte Bild angewendet.',
      videoHint:
        'Video/Stapel → muss genau {{frames}} Bild(er) haben und zu einem einzigen Video gehören.',
      nameLabel: 'Kanalname',
      namePlaceholder: 'z. B. GFP',
      alignLabel: 'Am Segmentierungskanal ausrichten',
      alignHint:
        'Phasenkorrelations-Registrierung, die eine kleine Tischdrift korrigiert.',
      multiVideoError:
        'Ein Video/Stapel kann nur zu Bildern eines einzigen Videos hinzugefügt werden. Wählen Sie Bilder aus einem Video oder laden Sie ein einzelnes Bild hoch.',
      uploading: 'Wird hochgeladen… {{percent}} %',
      adding: 'Wird hinzugefügt…',
      confirm: 'Kanal hinzufügen',
    },
    annotationsDeleted: 'Anmerkungen für {{count}} Bild(er) gelöscht',
    annotationsDeleteFailed:
      'Anmerkungen für {{count}} Bild(er) konnten nicht gelöscht werden',
    deleteAnnotationsDialog: {
      title: 'Anmerkungen löschen?',
      description:
        'Dies löscht die Segmentierungsanmerkungen für {{count}} ausgewählte Bild(er). Die Bilder bleiben erhalten, ihre Segmentierungsergebnisse werden jedoch entfernt. Dies kann nicht rückgängig gemacht werden.',
    },
    imagesDeleted: '{{count}} Bild gelöscht',
    imagesDeleted_other: '{{count}} Bilder gelöscht',
  },
  export: {
    lostJob:
      'Der Server kennt diesen Export nicht mehr: Er wurde vermutlich durch einen Neustart unterbrochen.',
    lostJobRestarted:
      'Der Server wurde neu gestartet, während dieser Export auf das Video-Tracking wartete; er wurde mit denselben Einstellungen neu gestartet.',
    startAgain: 'Erneut starten',
    // Neurite-only metric controls.
    neuriteMetrics: {
      title: 'Neuriten-Metriken',
      description:
        'Ordnet jeden Neuriten einem Soma zu und exportiert Tabellen pro Zelle samt Entwicklungsstadium, dazu eine Tabelle Intensity mit der Intensität von Somata und Neuriten auf jedem Kanal.',
      classify: 'Nicht-neuronale Somata herausfiltern',
      classifyHint:
        'Ein feinabgestimmter Klassifikator verwirft Wachstumskegel und Zellfragmente. Verworfene Objekte bleiben mit soma_neuronal = 0 in der Tabelle.',
      classifyOffWarning:
        'Ohne den Filter sieht ein Neurit, der im eigenen Wachstumskegel der Zelle endet, wie eine Verbindung zwischen zwei Zellen aus. Verbindungen werden überschätzt und die Hälfte jeder Länge dem falschen Objekt zugeschrieben.',
    },
    mtKymographs: {
      title: 'Kymograph-Geschwindigkeitsanalyse',
      description:
        'Erkennt bewegte Partikel auf einem Kymographen für jeden Mikrotubulus und exportiert ihre Geschwindigkeiten.',
      enable: 'Kymograph-Analyse einbeziehen',
      velocityMetrics: 'Geschwindigkeitsmetriken (CSV)',
      segmentedImages: 'Segmentierte Kymograph-Bilder (PNG)',
      modeKymograph: 'Kymograph (Raum × Zeit)',
      modeProfiles: 'Intensitätsprofile (pro Bild)',
      singleFrameHint:
        'Einzelbild — ein Kymograph benötigt eine Zeitreihe, daher wird nur das Intensitätsprofil exportiert.',
      profilesHint:
        'Exportiert pro Bild ein matplotlib-Diagramm der Intensität gegen die Position sowie die Intensitäts-CSV.',
      lineWidthLabel: 'Linienbreite (px)',
      lineWidthHelp:
        'Breite der entlang jedes Mikrotubulus abgetasteten Linie, quer dazu gemessen. 1 tastet ein einzelnes Pixel ab. Gilt für Kymographen und Intensitätsprofile gleichermaßen.',
      lineReduceLabel: 'Über die Breite',
      lineReduceHelp:
        'Wie die Pixel über die Breite zu einem Wert werden. Mittelwert entspricht ImageJ; Maximum ist heller, wird aber von einzelnen heißen Pixeln verzerrt.',
      lineReduceMean: 'Mittelwert',
      lineReduceMax: 'Maximum',
      minIntensityLabel: 'Min. Trajektorienintensität',
      minIntensityHelp:
        'Trajektorien verwerfen, die schwächer sind als so viele rohe Intensitätseinheiten über ihrem eigenen Hintergrund. Absolut, also unabhängig von der Bildskalierung — aber nicht zwischen Kanälen vergleichbar. Leer behält alle. Gilt nur für automatisch erkannte Trajektorien: gespeicherte Kymograph-Bearbeitungen werden so exportiert, wie sie gespeichert wurden.',
      trackedSelectionNotice:
        'Bei verfolgten Videos entscheidet die Auswahl nur, welche Videos exportiert werden; ihre Kymographen verwenden immer alle Frames. Teilweise ausgewählt: {{videos}}.',
    },
    mt: {
      sectionTitle: 'Mikrotubuli-Metriken',
      sectionDescription:
        'Pro-MT-Länge, -Fläche und kanalweise Intensität aus der rohen ND2/TIFF-Datei. Hintergrundkorrektur über den Median außerhalb der dilatierten MT-Maske.',
      intensityNote:
        'Die kanalweise Signalintensität — einschließlich der summierten (integrierten) Intensität — wird immer für jeden Kanal berechnet und in die Metriktabelle geschrieben. Keine Auswahl erforderlich.',
      wideNote:
        'Jeder Kanal erhält in metrics.csv eine eigene Zeile (siehe Spalte „channel“). Die Begleitdatei metrics_wide.csv — ein zusätzliches Blatt in metrics.xlsx — stellt alle Kanäle desselben Mikrotubulus in eine Zeile, mit einem Spaltensatz pro Kanal.',
      thicknessLabel: 'MT-Dicke (px)',
      thicknessHelp:
        'Breite des Abtastbands entlang jeder Polyline. 5 px entspricht dem typischen Mikrotubulus-Durchmesser bei 100× Widefield.',
      marginLabel: 'Hintergrundrand (× Dicke)',
      marginHelp:
        'Pixel innerhalb dieses Radius (Dicke × Multiplikator) von einem MT werden vom Hintergrund ausgeschlossen. Höher = konservativer.',
    },
    advancedExport: 'Erweiterter Export',
    advancedOptions: 'Erweiterte Export-Optionen',
    configureSettings:
      'Konfigurieren Sie Ihre Export-Einstellungen, um ein umfassendes Datenpaket zu erstellen',
    general: 'Allgemein',
    visualization: 'Visualisierung',
    exportContents: 'Export-Inhalte',
    selectContent:
      'Wählen Sie aus, welche Inhaltstypen in Ihren Export einbezogen werden sollen',
    includeOriginal: 'Originalbilder einschließen',
    includeVisualizations:
      'Visualisierungen mit nummerierten Polygonen einschließen',
    includeDocumentation: 'Dokumentation und Metadaten einschließen',
    selectedImages: 'Ausgewählte Bilder',
    imagesSelected: '{{count}} von {{total}} Bildern ausgewählt',
    selectAll: 'Alle Auswählen',
    allSelected: 'Alle {{count}} Bilder ausgewählt',
    selectAllProject: 'Alle {{count}} Bilder auswählen',
    selectNone: 'Nichts Auswählen',
    imageSelection: 'Bildauswahl',
    chooseImages:
      'Wählen Sie aus, welche Bilder in den Export einbezogen werden sollen',
    searchImages: 'Bilder suchen...',
    sortBy: 'Sortieren nach',
    sortOptions: {
      date: 'Datum',
      name: 'Name',
      status: 'Status',
    },
    showingImages: 'Zeige {{start}}-{{end}} von {{total}}',
    noImagesFound: 'Keine Bilder gefunden',
    qualitySettings: 'Qualitätseinstellungen',
    imageQuality: 'Bildqualität',
    compressionLevel: 'Komprimierungsgrad',
    outputResolution: 'Ausgabeauflösung',
    colorSettings: 'Farbeinstellungen',
    backgroundColor: 'Hintergrundfarbe',
    strokeColor: 'Strichfarbe',
    strokeWidth: 'Strichbreite',
    fontSize: 'Schriftgröße',
    showNumbers: 'Polygon-Nummern anzeigen',
    showLabels: 'Beschriftungen anzeigen',
    scaleConversion: 'Skalierungskonvertierung',
    pixelToMicrometerScale: 'Pixelgröße',
    scaleDescription:
      'Geben Sie an, wie viele Mikrometer ein Pixel repräsentiert, um Messungen umzurechnen',
    scaleMicrotubuleHint:
      'Bei Mikrotubuli-Videos verwendet jedes Video die in seiner eigenen Datei gespeicherte Pixelgröße; dieser Wert gilt nur für Videos ohne eigene. Ein hier eingegebener Wert ersetzt sie in den Metrik-Tabellen für alle Videos; die Kymographen behalten die eigene Pixelgröße jedes Videos.',
    scalePlaceholder: 'z.B. 0.5 (1 Pixel = 0.5 µm)',
    scaleUnit: 'µm/Pixel',
    scaleWarning:
      'Hinweis: Skalierungswert über 1 µm/Pixel deutet auf sehr geringe Vergrößerung hin. Bitte überprüfen.',
    outputSettings: 'Ausgabeeinstellungen',
    exportFormatsLabel: 'Exportformate',
    exportFormats: {
      yolo: 'YOLO-Format',
      excel: 'Excel-Format',
      json: 'JSON-Format',
    },
    // Progress panel specific
    title: 'Export-Fortschritt',
    readyToDownload: 'Export bereit zum Download',
    fallbackMode: 'Abruf-Modus',
    fallbackMessage:
      'Verwende Abruf für Fortschrittsaktualisierungen aufgrund von Verbindungsproblemen',
    exportToZip: 'Als ZIP-Archiv exportieren',
    generateExcel: 'Excel-Metriken generieren',
    includeCocoFormat: 'COCO-Format-Annotationen einschließen',
    includeJsonMetadata: 'JSON-Metadaten einschließen',
    microtubuleAnnotationsNote:
      'Mikrotubuli-Projekte exportieren Annotationen als ImageJ RoiSet + CVAT 1.1 (immer enthalten), jeweils mit der Tubulin-Typklasse. COCO/YOLO/JSON werden für Mikrotubuli nicht verwendet.',
    preparing: 'Export wird vorbereitet...',
    processing: 'Verarbeitung {{current}} von {{total}}',
    processingExport: 'Verarbeitung...',
    packaging: 'Paket wird erstellt...',
    completed: 'Export abgeschlossen',
    downloading: 'Herunterladen...',
    cancelling: 'Wird abgebrochen...',
    cancelled: 'Export abgebrochen',
    cancelExport: 'Export abbrechen',
    connected: 'Verbunden',
    disconnected: 'Getrennt',
    reconnecting: 'Verbinde neu...',
    startExport: 'Export Starten',
    cancel: 'Abbrechen',
    download: 'Herunterladen',
    retry: 'Wiederholen',
    close: 'Schließen',
    exportError: 'Export fehlgeschlagen',
    exportFailed: 'Export fehlgeschlagen',
    exportComplete: 'Export abgeschlossen',
    metricsExportComplete: 'Metriken-Export abgeschlossen',
    connectionError: 'Verbindung während Export verloren',
    serverError: 'Server-Fehler aufgetreten',
    invalidSelection: 'Bitte wählen Sie mindestens ein Bild aus',
    noData: 'Keine Daten für Export verfügbar',
    segmentationData: 'Segmentierungsdaten',
    spermMetrics: 'Spermien-Metriken',
    cocoFormat: 'COCO-Format',
    cocoFormatTitle: 'COCO-Format-Export',
    downloadJson: 'JSON herunterladen',
    formatsTab: 'Formate',
  },
  imageDeleted: 'Bild erfolgreich gelöscht',
  deleteImageFailed: 'Löschen des Bildes fehlgeschlagen',
  deleteImageError: 'Fehler beim Löschen des Bildes',
  imageAlreadyProcessing: 'Bild wird bereits verarbeitet',
  processImageFailed: 'Bildverarbeitung fehlgeschlagen',
  exportDialog: {
    title: 'Export-Optionen',
    includeMetadata: 'Metadaten einschließen',
    includeSegmentation: 'Segmentierung einschließen',
    includeObjectMetrics: 'Objekt-Metriken einschließen',
    exportMetricsOnly: 'Nur Metriken exportieren (XLSX)',
    selectImages: 'Bilder für Export auswählen',
    selectAll: 'Alle Auswählen',
    selectNone: 'Alle Abwählen',
    noImagesAvailable: 'Keine Bilder verfügbar',
  },
  docs: {
    // Kopfbereich
    badge: 'Dokumentation',
    title: 'SpheroSeg-Dokumentation',
    subtitle:
      'Alles, was die Plattform kann, für alle sieben Projekttypen — durchsuchbar',
    backTo: 'Zurück zu {{page}}',

    // Suche
    search: {
      placeholder: 'Dokumentation durchsuchen…',
      hint: 'Drücken Sie /, um zu suchen. Passende Abschnitte werden gefiltert und hervorgehoben.',
      results: '{{count}} passende(r) Abschnitt(e)',
      noResults: 'Keine Treffer',
      noResultsHint:
        'Versuchen Sie eine kürzere Suchanfrage oder einen Begriff wie „Kanal“, „Kymograf“, „Export“ oder „Schwellwert“.',
      clear: 'Suche zurücksetzen',
    },

    // Navigation
    navigation: 'Navigation',
    nav: {
      introduction: 'Einführung',
      gettingStarted: 'Erste Schritte',
      projectTypes: 'Projekttypen',
      uploadingImages: 'Daten hochladen',
      videosChannels: 'Videos & Kanäle',
      modelSelection: 'Modelle',
      segmentationProcess: 'Segmentierung',
      segmentationEditor: 'Editor',
      kymographs: 'Kymograph-Editor',
      exportFeatures: 'Export',
      automatedEssays: 'Automatisierte Assays',
      segmenter: 'Segmenter',
      sharedProjects: 'Freigabe',
      publicApi: 'Öffentliche API',
      troubleshooting: 'Fehlerbehebung',
    },

    // Einführung
    introduction: {
      title: 'Einführung',
      whatIs: 'Was ist SpheroSeg?',
      description:
        'SpheroSeg ist eine Plattform für KI-gestützte Segmentierung und Vermessung mikroskopischer Bilder und Zeitrafferaufnahmen. Sie bietet sieben Projekttypen auf Basis von dreizehn Segmentierungsmodellen, einen Editor für Polygone und Polylinien, bildübergreifendes Mikrotubuli-Tracking und einen Stapel-Export.',
      developedBy:
        'Die Plattform wurde von Ing. Michal Průšek, Doktorand an der Fakultät für Nuklearwissenschaften und Physikalische Ingenieurwissenschaften der Tschechischen Technischen Universität Prag und wissenschaftlicher Mitarbeiter am Institut für Informationstheorie und Automatisierung der Tschechischen Akademie der Wissenschaften (ÚTIA), unter der Betreuung von Ing. Adam Novozámský, Ph.D., und Prof. Ing. Filip Šroubek, Ph.D., DSc. entwickelt, in Zusammenarbeit mit dem Institut für Biochemie und Mikrobiologie der UCT Prag.',
      addresses:
        'Ausgangspunkt war die schwierige Aufgabe, Sphäroidgrenzen in der Mikroskopie zu bestimmen. Heute deckt die Plattform auch zerfallende Sphäroide, Wundheilungsassays, Spermienmorphologie, Mikrotubuli-Zeitraffer, Mikrokapseln und kultivierte Neuronen ab — jeweils mit eigenem Modell, eigenen Messgrößen und eigenem Exportformat.',
    },

    // Erste Schritte
    gettingStarted: {
      title: 'Erste Schritte',
      accountCreation: 'Konto anlegen',
      accountDescription:
        'Die Registrierung ist offen — es gibt keine Freigabewarteschlange. Ein Konto hält Ihre Projekte, Bilder und Ergebnisse zusammen.',
      accountSteps: {
        step1: 'Öffnen Sie die Registrierungsseite',
        step2: 'Geben Sie Ihre E-Mail-Adresse ein und wählen Sie ein Passwort',
        step3: 'Vervollständigen Sie Ihr Profil mit Name und Einrichtung',
        step4:
          'Die Sprache wechseln Sie über das Sprachsymbol neben Ihrem Profil in der Kopfzeile (auch in den Einstellungen, zusammen mit dem Design) — das Segmentierungsmodell wird je Projekt gewählt',
      },
      firstProject: 'Ihr erstes Projekt',
      projectDescription:
        'Ein Projekt enthält Bilder und die daraus erzeugten Segmentierungen. Sein Typ bestimmt, welche Modelle laufen, was der Editor zeigt und wie exportiert wird — wählen Sie ihn also bewusst. Um ein Projekt wiederzufinden, tippen Sie seinen Namen in das Suchfeld über der Galerie: Es durchsucht alle Ordner auf einmal, ohne auf Groß-/Kleinschreibung und Akzente zu achten.',
      projectSteps: {
        step1: 'Klicken Sie im Dashboard auf „Neues Projekt“',
        step2: 'Geben Sie einen Namen und optional eine Beschreibung ein',
        step3:
          'Wählen Sie den zu Ihrer Probe passenden Projekttyp – die Auswahl ist Pflicht, nichts ist vorausgewählt (siehe Projekttypen unten)',
        step4:
          'Klicken Sie auf „Projekt erstellen“ und laden Sie Ihre Daten hoch',
      },
    },

    // Projekttypen
    projectTypes: {
      title: 'Projekttypen',
      description:
        'Jedes Projekt hat einen Typ, den Sie beim Anlegen wählen. Er ist keine bloße Bezeichnung: Er bestimmt die verfügbaren Modelle, die erzeugte Geometrie, die Panels im Editor und die Dateien, die Sie beim Export erhalten.',
      types: {
        spheroid: {
          name: 'Sphäroide (Standard)',
          bestFor:
            'Für: Zellsphäroide in Hellfeld oder Phasenkontrast. Der einzige Typ mit Modellauswahl — gleich fünf davon.',
          output: 'Ergebnis: geschlossene Polygone mit optionalen Löchern.',
        },
        spheroidInvasive: {
          name: 'Zerfallende Sphäroide',
          bestFor:
            'Für: Sphäroide, die in eine Matrix auswandern. Die zentrale Kennzahl ist der Anteil außerhalb des Kerns (Index B); der kernverankerte Zerfallsindex wird daneben exportiert.',
          output:
            'Ergebnis: geschlossene Polygone; der dichte Kern wird als eigene Klasse vorhergesagt und grün gezeichnet.',
        },
        wound: {
          name: 'Wundheilung',
          bestFor:
            'Für: Zeitraffer von Scratch-Assays. Ergänzt eine Verschlusskurve über die gesamte Serie.',
          output:
            'Ergebnis: geschlossene Polygone über der offenen Wunde sowie ein Blatt mit der Wundfläche über die Zeit samt Diagramm.',
        },
        sperm: {
          name: 'Spermien',
          bestFor:
            'Für: Spermienmorphologie, gemessen in Teilen je Zelle — mit dem Standardmodell Kopf, Mittelstück und Schwanz, mit dem zweiteiligen Modell nur Kopf und Schwanz.',
          output:
            'Ergebnis: offene Polylinien mit Teilklasse und Instanz-ID, farblich als Grün, Orange und Cyan unterschieden.',
        },
        microtubules: {
          name: 'Mikrotubuli',
          bestFor:
            'Für: IRM-Zeitraffer von Mikrotubuli, mit bildübergreifendem Tracking, Intensität je Kanal und Kymografen.',
          output:
            'Ergebnis: offene Polylinien mit stabiler Track-ID; exportiert als ImageJ-ROIs und CVAT statt COCO oder YOLO.',
        },
        microcapsule: {
          name: 'Mikrokapseln',
          bestFor:
            'Für: runde Mikrokapseln im Hellfeld, auch wenn sie einander berühren.',
          output:
            'Ergebnis: ein geschlossenes Polygon je Kapsel. Vom Bildrand angeschnittene Kapseln fließen nicht in die Messwerte ein.',
        },
        neurite: {
          name: 'Neuriten & Somata',
          bestFor:
            'Für: kultivierte Neuronen in der Fluoreszenzmikroskopie. Es gibt zwei Modelle: Das Standardmodell liest allein den Tubulin-Kanal; das klassische segmentiert eine Zusammenführung der Kanäle, die Sie anhaken, für Bilder, in denen eine Zelle erst sichtbar wird, wenn mehrere Kanäle zusammengenommen werden. Die Frage ist, wie viel einer Zelle Zellkörper und wie viel Fortsatz ist.',
          output:
            'Ausgabe: geschlossene Polygone in zwei Klassen — Soma (der Zellkörper) und Neurit (die Fortsätze) — in Magenta und Cyan gezeichnet. Der Export vermisst jede Zelle und zusätzlich die Intensität von Somata und Neuriten auf jedem Kanal.',
        },
      },
      note: 'Wählen Sie den Typ vor dem Hochladen.',
      noteText:
        'Die Modellkompatibilität richtet sich nach dem Projekttyp; eine spätere Änderung bedeutet, dass vorhandene Ergebnisse nicht mehr mit dem Modell neu berechnet werden können, das sie erzeugt hat.',
    },

    // Daten hochladen
    uploadImages: {
      title: 'Daten hochladen',
      description:
        'Die Plattform nimmt sowohl Einzelbilder als auch Zeitrafferdaten an. Ein Video, eine ND2-Datei oder ein mehrseitiges TIFF wird zu einem Container mit einem Eintrag je Einzelbild.',
      formats: 'Unterstützte Formate und Grenzen',
      formatsTable: {
        kind: 'Art',
        extensions: 'Formate',
        limit: 'Maximale Größe',
        imagesLabel: 'Einzelbilder',
        imagesLimit: '20 MB pro Datei',
        videosLabel: 'Videos und Stapel',
        videosLimit: '100 GB pro Datei',
      },
      methods: 'Wege zum Hochladen',
      methodsDescription: 'Drei gleichwertige Möglichkeiten:',
      methodsList: {
        dragDrop: 'Dateien auf den Upload-Bereich ziehen',
        browse: 'Auf den Upload-Bereich klicken und Dateien auswählen',
        batch:
          'Einen ganzen Ordner ablegen — er wird rekursiv durchlaufen, bis zu 10 000 Dateien je Stapel',
        autoSegment:
          'Mit „Nach dem Hochladen automatisch segmentieren“ wandert alles direkt in die Warteschlange',
      },
      tiffNote: 'Ein TIFF kann beides sein.',
      tiffNoteText:
        'Ein TIFF wird als Stapel behandelt, wenn es größer als 20 MB ist oder tatsächlich mehrere Seiten enthält — der Dateikopf wird geprüft, sodass auch ein kleines Mehrkanal-TIFF korrekt verarbeitet wird. Die einzige Ausnahme ist ein einseitiges Farb-TIFF (RGB): Es ist eine Fotografie und bleibt unabhängig von der Größe ein gewöhnliches Bild, bis 512 MB.',
      note: 'Für beste Ergebnisse:',
      noteText:
        'achten Sie auf guten Kontrast zwischen Objekt und Hintergrund und darauf, dass die Datei ihre Pixelkalibrierung mitbringt, wenn Sie Messwerte in Mikrometern möchten. Ein Video-Upload ist eine einzige lange Anfrage — Übertragung und Einzelbildextraktion laufen gemeinsam, eine große ND2-Datei braucht also Zeit.',
    },

    // Videos & Kanäle
    videosChannels: {
      title: 'Videos, Einzelbilder und Kanäle',
      description:
        'Zeitraffer- und Mehrkanaldaten werden eigens behandelt: ein Container für die Aufnahme, ein Eintrag je Einzelbild und eine Kanalliste, die Sie im Editor steuern.',
      containers: 'Container und Einzelbilder',
      containerFacts: {
        frames:
          'Ein Upload wird zu einem Container plus einem Eintrag je Einzelbild; in der Oberfläche werden Einzelbilder ab 1 gezählt. Auch der Kymograph-Editor zählt Einzelbilder ab 1, wie der Bildzähler des Video-Editors, während die Spalten start_frame und end_frame des Kymograph-Exports Einzelbild-Indizes ab 0 sind; das Löschen eines Einzelbilds verschiebt die Nummern der späteren Einzelbilder im Editor, diese Indizes aber nicht.',
        hidden:
          'Der Container selbst erscheint nie in der Galerie und wird nie segmentiert — nur die Einzelbilder.',
        positions:
          'Eine an mehreren Tischpositionen aufgenommene ND2-Datei wird zu einem Projekteintrag je Position.',
        calibration:
          'Pixelgröße und Bildabstand werden aus der Datei gelesen, sofern vorhanden, und zur automatischen Umrechnung genutzt.',
      },
      channels: 'Kanäle',
      channelsDescription:
        'Jeder Kanal wird je Einzelbild als eigenes Bild gespeichert. Genau ein Kanal kann die Segmentierungsquelle sein — der Kanal, den das Modell liest.',
      channelControls: {
        visibility:
          'Ein Kontrollkästchen nimmt den Kanal in die Überlagerung auf',
        color: 'Ein Farbfeld legt seinen Farbton fest',
        rename: 'Ein Doppelklick auf den Namen benennt ihn um',
        opacity: 'Ein Regler stellt die Deckkraft von 0 bis 100 % ein',
        source: 'Die Segmentierungsquelle ist mit „● src“ markiert',
      },
      sourceNote: 'Prüfen Sie die Segmentierungsquelle.',
      sourceNoteText:
        'Ist kein Kanalname erkennbar, wird keine Quelle markiert und der erste Kanal verwendet. Bei Mikrotubuli hat das Folgen: Das Modell arbeitet nur mit IRM, auf einem Fluoreszenzkanal erzeugt es überzeugend aussehende Polylinien, unter denen nichts liegt.',
      windowLevel: '16-Bit-Daten darstellen',
      windowLevelDescription:
        'Bilder mit hoher Bittiefe werden über die Regler Min und Max dargestellt, ergänzt um Helligkeit und Kontrast. Darüber zeigt ein Histogramm des aktiven Kanals die Daten auf derselben Achse wie die Regler, mit dem Fenster darüber, und Auto passt Min und Max wie Auto in ImageJ an das aktuelle Bild an; jedes weitere Drücken sättigt stärker. Das Fenster gilt je Kanal und nicht gemeinsam: Ein Kanal wird beim ersten Anzeigen automatisch an seine eigenen Daten angepasst, behält danach Ihre Grenzen und erweitert seinen Bereich nur, wenn hellere Bilder auftauchen. Min, Max, Helligkeit und Kontrast werden für jedes Bild (ein Video zählt als ein Bild) und für Ihr Konto gespeichert, ohne dass Sie speichern müssen: Das Bild öffnet sich so, wie Sie es zuletzt verlassen haben, auch nach dem Neuladen oder an einem anderen Computer. Kanäle, die Sie nie angepasst haben, werden weiterhin automatisch angepasst, und Zurücksetzen stellt für das Bild die automatische Anpassung wieder her. Kanalfarben und Deckkraft werden ebenfalls gespeichert. Bild glätten, oben in der Karte Anzeige, mischt beim Vergrößern benachbarte Pixel; ausgeschaltet erscheint jedes Bildpixel als scharfes Quadrat. Dieser Schalter wird in diesem Browser gespeichert, und Zurücksetzen ändert ihn nicht.',
      navigation: 'Durch Einzelbilder navigieren',
      keys: {
        step: 'Vorheriges / nächstes Einzelbild',
        play: 'Abspielen oder anhalten — feste 10 Bilder pro Sekunde, Stopp beim letzten Bild',
      },
      mtExtras: 'Zusätzlich bei Mikrotubuli-Projekten',
      mtExtrasList: {
        registration:
          'Kanalregistrierung beim Hochladen: richtet jeden Kanal per ganzzahliger Pixelverschiebung am ersten aus, sodass nichts interpoliert wird.',
        addChannel:
          'Kanal hinzufügen: hängt nachträglich einen weiteren Kanal an ausgewählte Einzelbilder an — entweder ein Bild auf alle geprägt oder ein Video Bild für Bild zugeordnet.',
        tracking:
          'Bildübergreifendes Tracking läuft automatisch, sobald alle Einzelbilder fertig sind, und gibt jedem Filament eine stabile Identität und Farbe. Vorher wird jedes von der Projektseite aus segmentierte Einzelbild noch einmal mit den Kurven seiner beiden Nachbarbilder dekodiert, damit ein Filament von Bild zu Bild gleich geteilt wird; ein Einzelbild, das Sie bearbeitet oder im Editor neu segmentiert haben, bleibt, wie es ist.',
        kymographs:
          'Sobald ein Video verfolgte Mikrotubuli hat, bietet die Projektseite eine Ansicht Kymographen und der Video-Editor eine Schaltfläche Kymographen, die den Kymograph-Editor öffnet.',
        flatField:
          'Ungleichmäßige Ausleuchtung (Flat Field), Frage beim Hochladen: Nachdem Sie eine .nd2- oder .tif-Datei in einem Mikrotubuli-Projekt abgelegt haben, fragt die App, ob sie korrigiert werden soll. Für ein Ja brauchen Sie für jeden Fluoreszenzkanal eine Aufnahme einer fluoreszierenden Lösung, auf das Glas fokussiert, mit demselben Objektiv, Laser, TIRF-Winkel und derselben Vergrößerung, auf demselben Teil des Kamerachips (oder auf einem größeren, wenn beide Dateien .nd2 sind: Dann passt eine Aufnahme des ganzen Chips für jeden Ausschnitt). Dann werden die Bilder selbst korrigiert, einmalig und endgültig, sodass ein Filament in einer Ecke demselben Filament in der Mitte in Aussehen und Messwert deutlich näher kommt (unkorrigiert sind die Ecken bis zu etwa 40 % dunkler), und Editor, Segmentierung, Kymographen und Exporte verwenden die korrigierten Bilder. Die Originaldaten bleiben wie aufgenommen erhalten. Die Lösungsaufnahme ist nötig, weil ein rohes TIRF-Bild gleichmäßig ausgeleuchtet aussieht: Etwa 90 % jedes Pixelwerts sind der Kamera-Offset, und die Ungleichmäßigkeit steckt in den wenigen Zählwerten darüber. Ohne Referenz wird nichts korrigiert; IRM, hinzugefügte Kanäle, Einzelbilder und als .mp4 oder .avi hochgeladene Filme (kodierte Bilder, keine Kamerawerte) werden nie korrigiert. Eine Referenz einer anderen Laserlinie, eine für ein verlässliches Profil zu dunkle, eine mit anderer Kamera, Vergrößerung oder von einem anderen Teil des Chips, eine mit Luftblase oder Kammerrand und eine übersteuerte werden nicht verwendet, und die Upload-Karte sagt warum.',
      },
    },

    // Modelle
    modelSelection: {
      title: 'Modelle',
      description:
        'Dreizehn Modelle, jedes an die Projekttypen gebunden, für die es gedacht ist. Die Auswahl zeigt nur kompatible Modelle: Standard-Sphäroidprojekte wählen unter fünf, Spermienprojekte sowie Neuriten- und Soma-Projekte jeweils zwischen zwei, alle anderen Typen haben genau eines.',
      spheroidModels: 'Sphäroidmodelle — Sie haben die Wahl',
      specialisedModels: 'Spezialmodelle — an einen Projekttyp gebunden',
      models: {
        hrnet: {
          name: 'HRNet (ausgewogen)',
          inferenceTime: 'Etwa 0,20 s pro Bild',
          bestFor:
            'Am besten für: ein ausgewogener Ausgangspunkt, wenn Ränder und Tempo beide zählen.',
          description:
            'Behält im gesamten Netz einen hochauflösenden Zweig bei, statt erst zu kodieren und dann zu dekodieren, und bewahrt so Randdetails.',
        },
        cbam: {
          name: 'CBAM-ResUNet (präzise)',
          inferenceTime: 'Etwa 0,38 s pro Bild',
          bestFor:
            'Am besten für: Publikationsabbildungen und schwierige Ränder, bei rund doppeltem Aufwand gegenüber HRNet.',
          description:
            'Residual-U-Net mit Kanal- und Raumaufmerksamkeit auf jeder Stufe — die präzisesten Ränder der fünf.',
        },
        unet: {
          name: 'UNet (am schnellsten)',
          inferenceTime: 'Etwa 0,18 s pro Bild',
          bestFor:
            'Am besten für: große Stapel, bei denen Durchsatz wichtiger ist als das letzte Prozent Genauigkeit.',
          description:
            'Ein schlichtes U-Net, trainiert auf dem SpheroHQ-Datensatz und auf Durchsatz optimiert.',
        },
        segformer: {
          name: 'SegFormer',
          inferenceTime: 'Etwa 0,20 s pro Bild',
          bestFor:
            'Am besten für: die höchste gemessene Genauigkeit auf Hellfeld-Sphäroiden — 93 % IoU.',
          description:
            'Transformer-basiert (SegFormer-B0): hierarchischer Encoder mit leichtgewichtigem MLP-Decoder.',
        },
        mamba: {
          name: 'Mamba-UNet',
          inferenceTime: 'Etwa 0,24 s pro Bild',
          bestFor:
            'Am besten für: Bilder, die den Trainingsdaten nicht ähneln — anderes Labor, unbekannte Optik, wirkstoffbehandelt oder ungewöhnliche Morphologien.',
          description:
            'U-Net mit bidirektionalem State-Space-Flaschenhals, gewählt wegen seiner Robustheit außerhalb der Trainingsverteilung.',
        },
        disintegration: {
          name: 'Sphäroid-Zerfall',
          inferenceTime:
            'Etwa 0,70 s pro Bild · kein Schwellenwert — entschieden wird per Argmax',
          bestFor: 'Verwendet von: Projekten mit zerfallenden Sphäroiden.',
          description:
            'UNet++ mit EfficientNet-B5-Encoder, das drei Klassen vorhersagt — Hintergrund, Korona und dichter Kern. Der Kern wird direkt vorhergesagt statt abgeleitet, und erst das macht den Anteil außerhalb des Kerns und den Zerfallsindex belastbar. Ist die Pixelgröße des Bildes bekannt – aus der Datei oder dem Projektkopf – und liegt sie zwischen 0,64 und 2,56 µm/px, wird das Bild auf die 1,28 µm/px umgerechnet, bei denen das Modell validiert wurde, und die Umrisse werden auf Ihr Bild zurückübertragen.',
        },
        wound: {
          name: 'Wundheilung',
          inferenceTime: 'Etwa 0,03 s pro Bild',
          bestFor: 'Verwendet von: Wundheilungsprojekten.',
          description:
            'U-Net mit MiT-B5-Encoder für binäre Wundsegmentierung, 90 % IoU auf einem externen Testsatz. Intern arbeitet es mit 256×256 und skaliert hoch — daher die Geschwindigkeit und die Glättung feiner Randdetails.',
        },
        sperm: {
          name: 'Spermienmorphologie',
          inferenceTime: 'Etwa 0,30 s pro Bild',
          bestFor:
            'Verwendet von: Spermienprojekten, als Standard. Misst drei Teile je Zelle — Kopf, Mittelstück und Schwanz.',
          description:
            'Mehrklassige Instanzsegmentierung, die Kopf, Mittelstück und Schwanz direkt als Polylinien erzeugt — über Skelettextraktion statt über geschwellte Flecken.',
        },
        spermTwoPart: {
          name: 'Spermienmorphologie (Kopf + Schwanz)',
          inferenceTime:
            'Etwa 0,30 s pro Bild — dieselbe Verarbeitung wie Spermienmorphologie',
          bestFor:
            'Verwendet von: Spermienprojekten, wenn Sie es anstelle des Standardmodells wählen. Für Material, das nur als Kopf und Schwanz annotiert und gemessen wird, ohne separates Mittelstück.',
          description:
            'Dieselbe Architektur wie Spermienmorphologie, ausgehend von diesem Modell feinabgestimmt auf Spermien, die nur als Kopf und Schwanz annotiert sind. Jede Zelle wird als zwei Polylinien ausgegeben — der Kopf, der hier den gesamten helikalen Abschnitt umfasst, verbunden mit dem Schwanz. Die Grenze zwischen Kopf und Schwanz ist damit gelernt und entsteht nicht dadurch, dass das Mittelstück einem Nachbarteil zugeschlagen wird.',
        },
        microtubule: {
          name: 'Mikrotubuli (V16)',
          inferenceTime:
            'Etwa 0,6–2,5 s pro Bild · Schwellwert fest auf 0,995, nicht einstellbar',
          bestFor: 'Verwendet von: Mikrotubuli-Projekten. Nur IRM-Bilder.',
          description:
            'Ein nnU-Net-ResEnc-M-Netz sagt den Filamentvordergrund vorher; ein krümmungsbegrenzter Instancer trennt ihn anschließend in einzelne Mittellinien und löst jede Kreuzung unter einer festen Krümmungsschranke auf. Ausschließlich auf synthetischen Bildern trainiert. Die Laufzeit skaliert mit der Zahl der Filamente, nicht nur mit der Bildgröße.',
        },
        microcapsule: {
          name: 'Mikrokapseln',
          inferenceTime: 'Etwa 0,30 s pro Bild',
          bestFor: 'Verwendet von: Mikrokapselprojekten.',
          description:
            'Ein kompaktes U-Net, destilliert aus Meta SAM 3, mit Watershed zum Trennen sich berührender Kapseln. Vom Bildrand angeschnittene Kapseln werden markiert und aus den Messwerten ausgenommen.',
        },
        neuriteSoma: {
          name: 'Neurit / Soma',
          inferenceTime:
            'Etwa 12 s für ein Bild von 2048 × 2048 · kein Schwellenwert — entschieden wird per Argmax',
          bestFor:
            'Verwendet von: Neuriten- und Soma-Projekten. Nur Fluoreszenz, Tubulin-Kanal.',
          description:
            'Ein Ensemble aus drei Folds von nnU-Net v2 ResEnc-M, im Logit-Raum gemittelt, mit Spiegelungs-Augmentierung zur Inferenzzeit und einem clDice-Topologieterm, der dünne Fortsätze zusammenhängend statt perlenartig hält. Auf zurückgehaltenen Daten Dice 0,832 Neurit / 0,915 Soma. Trainiert auf Leica-Konfokaldaten bei etwa 0,180 µm/px — bei halber Pixelgröße kommt jedes Soma meist zweigeteilt zurück, prüfen Sie Somazahlen also zuerst.',
        },
        neuriteSomaMerged: {
          name: 'Neurit / Soma (zusammengeführte Kanäle)',
          inferenceTime:
            'Etwa 2,6 s für ein Bild von 1024 × 1024 · kein Schwellenwert — es entscheidet ein Argmax',
          bestFor:
            'Verwendet von: Neuriten- und Soma-Projekten, wenn Sie es wählen. Für Fluoreszenzbilder, in denen eine Zelle erst sichtbar wird, wenn mehrere Kanäle zusammengenommen werden, bei einigermaßen kräftiger Färbung.',
          description:
            'Ein Ensemble aus vier Folds von nnU-Net v2 ResEnc-M, gemittelt im Logit-Raum mit Spiegel-Augmentierung zur Testzeit. Vor dem Segmentieren haken Sie einen oder mehrere Kanäle an; jeder wird auf sein eigenes Hintergrundrauschen normiert und sie werden per pixelweisem Maximum zu einem Graustufenbild zusammengeführt, das das Netz sieht. Trainiert auf 15 von Hand korrigierten Bildern aus vier Wells bei etwa 0,18 µm/px. Jedes Well wurde einmal zurückgehalten: Dice 0,843 Neurit / 0,879 Soma. Das ist der Wert eines Folds; für das ganze Ensemble bleiben keine zurückgehaltenen Bilder übrig. Bei schwacher Färbung findet es nur einen Teil der Neuriten und oft keine Somata, prüfen Sie solche Bilder daher im Editor. Außerdem markiert es große unaufgeräumte Zellkörper als Somata, die ein Annotator ausgelassen haben kann.',
        },
      },
      howToSelect: 'Ein Modell wählen',
      selectionSteps: {
        step1:
          'Öffnen Sie ein Projekt — das Modell steht oben, direkt rechts neben dem Projekttyp',
        step2:
          'Die Auswahl zeigt nur Modelle, die dieser Projekttyp ausführen kann, und beginnt beim genauesten',
        step3:
          'Wählen Sie die Bilder und klicken Sie auf Segmentieren; das Modell des Projekts wird verwendet',
        step4:
          'Der Erkennungsschwellwert ist je Modell fest — und zwei Modelle haben gar keinen, sie entscheiden per Argmax — pro Lauf gibt es also nichts einzustellen',
        step5:
          'Wählen Sie bei einem Mehrkanalvideo, welchen Kanal das Modell lesen soll',
        step6:
          'Nur die Projektinhaberin oder der Projektinhaber kann das Modell ändern; Mitarbeitende segmentieren mit dieser Wahl',
      },
      thresholdNote: 'Erkennungsschwellwerte sind je Modell fest.',
      thresholdNoteText:
        'Es gibt keine Schwellwert-Einstellung in der Oberfläche: Jedes Modell, das einen Schwellwert nutzt, verwendet den Schnitt, mit dem es validiert wurde — beim Mikrotubuli-Modell 0,995 —, und zwei Modelle (Sphäroid-Zerfall, Neurit / Soma) haben gar keinen: Sie entscheiden per Argmax. Auch das klassische Neuritenmodell hat keine Einstellung: Es leitet seinen Schnitt aus dem Rauschen des jeweiligen Bildes ab. Ein niedrigerer Schwellwert findet nicht mehr echte Objekte — er findet mehr mit schwächerer Evidenz, und auf einem Nicht-IRM-Kanal folgt die Mikrotubuli-Ausgabe bei keiner Einstellung dem Bild. Fehlen Detektionen, prüfen Sie stattdessen den Eingangskanal.',
      tip: 'Tipp:',
      tipText:
        'Beginnen Sie mit dem Standardmodell. Greifen Sie zu CBAM-ResUNet, wenn Ränder wichtiger sind als Geschwindigkeit, und zu Mamba-UNet, wenn Ihre Bilder niemandes Trainingsdaten ähneln.',
    },

    // Segmentierungsablauf
    segmentationProcess: {
      title: 'Der Segmentierungsablauf',
      description:
        'Die Segmentierung läuft im Hintergrund über eine Warteschlange, sodass Sie während eines Stapels weiterarbeiten können. Den Fortschritt sehen Sie live.',
      queueBased: 'Verarbeitung über eine Warteschlange',
      queueDescription: 'Die Warteschlange ist für große Stapel gebaut:',
      queueFeatures: {
        realTime:
          'Live-Status: Der Fortschritt kommt über WebSocket, abgesichert durch HTTP-Abfragen, sodass ein Verbindungsabbruch keinen Auftrag hängen lässt',
        batch: 'Stapelverarbeitung: bis zu 10 000 Bilder in einem Vorgang',
        priority:
          'Faire Reihenfolge: Kürzlich bediente Nutzer werden zurückgestuft, damit ein langes Video nicht die gesamte GPU belegt',
        recovery:
          'Wiederaufnahme: Unterbrochene Arbeit wird wiederholt statt verworfen, mit ausgewiesener Fehlermeldung',
      },
      workflow: 'Der Ablauf',
      workflowSteps: {
        step1: 'Laden Sie Bilder oder Videos in ein Projekt',
        step2:
          'Wählen Sie die zu verarbeitenden Bilder, oder keines, um alle zu verarbeiten',
        step3:
          'Klicken Sie auf Segmentieren — das Modell des Projekts wird verwendet, es gibt nichts zu wählen',
        step4:
          'Wählen Sie bei einem Mehrkanalvideo den Kanal, den das Modell lesen soll',
        step5: 'Verfolgen Sie den Fortschritt über die Statusanzeigen',
        step6:
          'Öffnen Sie ein Bild im Editor, um das Ergebnis zu prüfen und zu korrigieren',
      },
      polygonTypes: 'Was die Modelle erzeugen',
      polygonDescription: 'Je nach Modell zwei Arten von Geometrie:',
      polygonTypesList: {
        external:
          'Äußere Polygone: der Objektumriss — Sphäroide, Wunden, Kapseln',
        internal:
          'Innere Polygone: Löcher innerhalb eines Objekts, die von seiner Fläche abgezogen werden',
        polyline:
          'Polylinien: offene Pfade mit Länge, aber ohne Fläche, erzeugt von den Mikrotubuli- und Spermienmodellen',
      },
      processingNote: 'Die Rechenzeit hängt vom Modell ab:',
      processingTimes:
        'Das Wundmodell braucht rund 0,03 s pro Bild und die Sphäroidmodelle 0,2–0,4 s, während das Mikrotubuli-Modell etwa 0,6–2,5 s pro Bild benötigt, weil das Trennen einzelner Filamente der teure Teil ist.',
    },

    // Editor
    segmentationEditor: {
      title: 'Der Segmentierungseditor',
      description:
        'Hier prüfen und korrigieren Sie Ergebnisse. Bearbeitungsmodi (manche nur in den Projekttypen, für die sie gedacht sind), vollständige Tastatursteuerung und Panels, die sich mit dem Projekttyp ändern.',
      editingModes: 'Bearbeitungsmodi',
      modes: {
        view: {
          title: 'Ansicht (V)',
          description:
            'Auswählen, verschieben, zoomen. Ein Klick auf eine Form wählt sie aus und wechselt zur Knotenbearbeitung.',
        },
        editVertices: {
          title: 'Knoten bearbeiten (E)',
          description:
            'Ziehen Sie Knoten, um einen Rand zu verfeinern. Ein Rechtsklick löscht einen Knoten. Erfordert eine ausgewählte Form.',
        },
        addPoints: {
          title: 'Punkte hinzufügen (A)',
          description:
            'Fügt Knoten ein, verlängert eine Polylinie am näheren Ende oder verbindet zwei Polylinien Ende an Ende. Erfordert eine ausgewählte Form.',
        },
        createPolygon: {
          title: 'Polygon erstellen (N)',
          description:
            'Klicken Sie eine geschlossene Form; ein Klick nahe dem ersten Punkt schließt sie. Mindestens drei Punkte.',
        },
        createPolyline: {
          title: 'Polylinie erstellen (P)',
          description:
            'Klicken Sie einen offenen Pfad für ein Mikrotubulus oder ein Spermienteil. Abschluss mit Enter oder Doppelklick.',
        },
        sliceMode: {
          title: 'Schneiden (S)',
          description:
            'Teilt eine Form mit einer Linie aus zwei Klicks. Funktioniert bei geschlossenen Polygonen und bei Polylinien. Die größere Hälfte bleibt die ursprüngliche Form (mit ihrem Track, falls vorhanden); beide Hälften behalten, ob es ein Umriss oder ein Loch ist, ihre Klasse und ihr Typ-Label.',
        },
        erasePolyline: {
          title: 'Radierer (X)',
          description:
            'Nur in Mikrotubuli-Projekten. Über Mikrotubuli ziehen: Der Teil unter dem Radierer verschwindet schon beim Zeichnen, und wird die Mitte eines Mikrotubulus radiert, teilt er sich in zwei – ohne vorherige Auswahl. Den Radius (in Bildpixeln) stellen Sie mit dem Schieberegler in der oberen Leiste oder mit [ und ] ein. Das längste Stück behält Track, Namen und Farbe des Mikrotubulus; die übrigen Stücke werden neue Mikrotubuli in diesem Frame. Alle Stücke behalten ihr Typ-Label. Ein verfolgter Mikrotubulus, der vollständig radiert wird, wird nur aus diesem Frame entfernt, auf dem Server, und lässt sich nicht rückgängig machen. Ist die Segmentierungsquelle des Videos ein Kanal, der als ein einzelnes, auf seine Frames angewendetes Bild hinzugefügt wurde, kopiert das Speichern den Frame auch in die übrigen Frames, die dieses Bild abdeckt; der Schnitt erreicht also auch sie. Esc bricht den Strich ab; alles andere, was ein Strich bewirkt, ist ein Rückgängig-Schritt.',
        },
        deletePolygon: {
          title: 'Polygon löschen (D)',
          description:
            'Klicken oder zeichnen Sie über Formen: Alles, was der Strich berührt, wird blass dargestellt und beim Loslassen der Maustaste gelöscht. Esc bricht den Strich ab. Rückgängig stellt Formen ohne Track wieder her. Getrackte Mikrotubuli werden auf dem Server entfernt und lassen sich nicht wiederherstellen; deshalb wird vorher einmal für alle gefragt, ob sie aus diesem Frame oder aus dem ganzen Video entfernt werden sollen. Der Modus bleibt aktiv.',
        },
      },
      keyFeatures: 'Was der Editor bietet',
      features: {
        undoRedo:
          'Rückgängig und Wiederholen für Geometrie und Eigenschaften. Die Historie gilt je Einzelbild und wird beim Bildwechsel zurückgesetzt.',
        saving:
          'Gespeichert wird ausdrücklich: mit der Schaltfläche Speichern oder Strg+S. Wer den Editor mit ungespeicherten Änderungen über die Brotkrümelnavigation, die Schaltfläche Kymographen oder Kymograph anzeigen verlässt, wird gefragt, ob zuerst gespeichert werden soll.',
        zoomPan:
          'Zoom am Mauszeiger, Verschieben per Ziehen und Einpassen mit R oder 0. Konturen, Punkte und ihre Hervorhebung behalten ab Zoom 0,7× dieselbe Größe auf dem Bildschirm; weiter herausgezoomt werden die Konturen dünner, damit sie ein verkleinert dargestelltes großes Bild nicht verdecken. Bei jedem Zoom lässt sich das Bild verschieben, bis jeder seiner Ränder die Mitte der Ansicht erreicht.',
        polygonManagement:
          'Eine Formenliste mit Mehrfachauswahl, Ein- und Ausblenden, Umbenennen und Löschen.',
        keyboardShortcuts:
          'Vollständige Tastatursteuerung — H oder ? zeigt die Liste in der App.',
        realTimeFeedback:
          'Modusbezogene Hinweise auf der Zeichenfläche und eine laufende Zählung von Formen und Knoten.',
      },
      shortcuts: 'Tastenkürzel',
      shortcutCategories: {
        modes: 'Modi',
        actions: 'Aktionen',
        view: 'Ansicht',
      },
      shortcutsList: {
        v: 'Ansichtsmodus',
        e: 'Knoten bearbeiten',
        a: 'Punkte hinzufügen',
        n: 'Polygon erstellen',
        p: 'Polylinie erstellen',
        s: 'Schneiden',
        d: 'Polygon löschen',
        x: 'Radierer (Mikrotubuli-Projekte)',
        brackets: 'Radierer-Radius kleiner / größer',
        tab: 'Durch die Modi blättern',
        ctrlZ: 'Rückgängig',
        ctrlY: 'Wiederholen',
        ctrlS: 'Speichern',
        delete: 'Ausgewählte Form löschen',
        enter: 'Begonnene Polylinie abschließen',
        escape: 'Abbrechen und zur Ansicht zurückkehren',
        zoom: 'Vergrößern und verkleinern',
        reset: 'Bild ins Fenster einpassen',
        pan: 'Gedrückt halten und ziehen, um in jedem Modus zu verschieben',
        help: 'Kürzelliste anzeigen',
      },
      workingWithPolygons: 'Mit Formen arbeiten',
      polygonSteps: {
        step1: 'Klicken Sie eine Form an, um sie auszuwählen',
        step2: 'Wechseln Sie in den Modus, der zu Ihrer Änderung passt',
        step3: 'Nehmen Sie die Änderung mit der Maus vor',
        step4:
          'Blenden Sie Formen über die Liste rechts aus, benennen Sie sie um, wählen Sie mehrere aus oder löschen Sie sie',
        step5: 'Speichern Sie mit Strg+S',
      },
      saveNote: 'Es gibt kein fortlaufendes automatisches Speichern.',
      saveNoteText:
        'Ihre Arbeit wird nur gespeichert, wenn Sie Speichern oder Strg+S drücken oder „Speichern und verlassen“ wählen, wenn die Brotkrümelnavigation, die Schaltfläche Kymographen oder Kymograph anzeigen nachfragt. Der Wechsel zu einem anderen Bild oder Frame speichert nicht — ungespeicherte Änderungen am aktuellen Bild werden verworfen. Wurde das Bild nach dem Öffnen auf dem Server geändert (ein Tracking-Lauf wurde abgeschlossen oder jemand anderes hat gespeichert), wird das Speichern abgelehnt und ein Neuladen angeboten: Überschreiben könnte getrackte Mikrotubuli auf den anderen Bildern löschen. In einem Video entfernt das Löschen einer getrackten Form und Speichern sie aus allen Bildern.',
      typeSpecific: 'Was sich je nach Projekttyp ändert',
      typeSpecificList: {
        microtubules:
          'Mikrotubuli: ein Instanz-Panel mit stabilen Farben je Track, eigene Typbezeichnungen, Zuweisung für den ganzen Track, Übertragen in die folgenden Frames oder auf andere Bilder des Projekts, Löschen eines Tracks sowie eine Schaltfläche Kymographen, die den Kymograph-Editor öffnet.',
        sperm:
          'Spermien: ein Instanz-Panel, in dem Sie vor dem Zeichnen aktive Zelle und Teil wählen, sowie Neuzuordnung über das Kontextmenü.',
        disintegration:
          'Zerfallende Sphäroide: Der dichte Kern wird grün gezeichnet. Der Anteil außerhalb des Kerns und der Zerfallsindex werden erst beim Export berechnet.',
      },
    },

    kymographs: {
      title: 'Kymograph-Editor',
      description:
        'Jeder verfolgte Mikrotubulus (eine trackId) hat einen Kymographen: eine Zeile für jeden Frame des Videos, entlang des Mikrotubulus abgetastet. Im Kymograph-Editor korrigieren Sie, was KymoButler erkannt hat, zeichnen, was es übersehen hat, und speichern das Ergebnis; der Export misst dann, was Sie gespeichert haben.',
      opening: 'So öffnen Sie ihn',
      openingList: {
        projectPage:
          'Von der Projektseite: auf Kymographen umschalten und eine Karte anklicken.',
        videoEditor:
          'Aus dem Video-Editor (Videomodus, Mikrotubuli-Projekt): Die Schaltfläche Kymographen öffnet den ausgewählten Mikrotubulus, wenn er verfolgt ist, sonst den ersten. Video-Editor im Kymograph-Editor führt zurück zum Frame der Zeile, auf die Sie zuletzt gezeigt haben, sonst zum ersten Frame des Mikrotubulus.',
        contextMenu:
          'Klicken Sie mit der rechten Maustaste auf eine Polylinie und wählen Sie Kymograph anzeigen.',
        untracked:
          'Eine Polylinie ohne Track öffnet sich schreibgeschützt: Sie sehen ihren Kymographen und ihre Erkennung, ihre Trajektorien lassen sich aber nicht speichern. Hat sie beim Öffnen des Editors schon einen Track, öffnet der Editor stattdessen diesen Track.',
        precomputed:
          'Kymographen werden im Hintergrund berechnet, sobald ein Video getrackt ist; ein Mikrotubulus öffnet sich daher meist sofort mit seinem Kymographen. Ist er noch nicht fertig, zeigt der Editor das Vorschaubild des Mikrotubulus vergrößert mit Kymograph wird berechnet…, bis der vollständige Kymograph da ist. Bei Linienbreite 1, der Voreinstellung, werden die Mikrotubuli direkt vor und nach dem geöffneten vorab geladen, sodass Zurück / Weiter sie sofort zeigt.',
      },
      editing: 'Trajektorien bearbeiten',
      editingList: {
        tools:
          'Die Werkzeuge liegen wie im Video-Editor auf der Leiste links vom Kymographen: V wählt aus, P zeichnet (Klick fügt einen Punkt hinzu, Doppelklick oder Enter beendet, Esc bricht ab; ein Beginn an einem Ende der ausgewählten Trajektorie verlängert sie von dort), S teilt eine Trajektorie wie Schneiden im Video-Editor (Trajektorie anklicken, dann zwei Punkte einer Linie quer darüber; Esc geht einen Schritt zurück), J verbindet zwei Trajektorien, D löscht die angeklickte Trajektorie. Tab und Umschalt+Tab wechseln das Werkzeug, wenn der Fokus auf der Seite, dem Kymographen oder der Leiste liegt (sonst verschiebt Tab wie üblich den Fokus), und tun mitten im Zeichnen, Verbinden oder Schneiden nichts; ein erneuter Klick auf das aktive Werkzeug kehrt zu Auswählen zurück. (Bis Dezember 2026 zeichnete D und verband M.)',
        vertices:
          'Einen Scheitelpunkt der ausgewählten Trajektorie verschieben Sie durch Ziehen und löschen ihn per Rechtsklick; Umschalt+Klick auf ein Segment der ausgewählten Trajektorie fügt einen ein.',
        firstEdit:
          'Die erste Bearbeitung einer erkannten Trajektorie wandelt sie in Ankerpunkte um (Ramer–Douglas–Peucker, Toleranz 0,5 Spalten) und markiert sie als bearbeitet (lange Striche); eine von Ihnen gezeichnete Trajektorie ist manuell (kurze Striche); erkannte Trajektorien bleiben durchgezogen.',
        rules:
          'Entlang einer Trajektorie liegt jeder Punkt auf einem späteren Frame als der vorige, Punkte bleiben auf dem Kymographen, und eine Trajektorie behält mindestens 2 Punkte.',
        splitMerge:
          'Verbinden fügt zwei Trajektorien an den angeklickten Punkten zusammen, in beliebiger Reihenfolge: die frühere bis zu ihrem Punkt, dann die spätere ab ihrem Punkt, sodass kein Frame je zwei Punkte trägt.',
        redetect:
          'Neu erkennen ersetzt nach einer Bestätigung alle Trajektorien, als ein Schritt, den Sie rückgängig machen können. Min. Intensität im Editor gilt nur für Neu erkennen.',
        metrics:
          'Die Tabelle misst Ihre Trajektorien mit demselben Code wie erkannte (Glättung über 2,5 Frames, eine Pause ist höchstens 0,10 Spalten pro Frame, ein Lauf dauert mindestens 6 Frames), nachdem jeder Frame zwischen Ihren Punkten linear interpoliert wurde. Sie verwendet Linienbreite, Reduktion über die Breite und Intensitätsbreite des Editors. Geschwindigkeits-CSV lädt diese Zahlen herunter; solange die Tabelle Wird aktualisiert… anzeigt, ist die Schaltfläche deaktiviert, bis Ihre Trajektorien neu gemessen sind. Die Spalte Rand zeigt ← → ↔, wenn eine Trajektorie das linke oder rechte Ende des Kymographen erreicht, und ↑ ↓ ↕, wenn sie den ersten oder letzten Frame erreicht (bis auf 5 Frames): Ihr Lauf ist dann durch das Sichtfeld oder die Aufnahme abgeschnitten.',
        display:
          'Anzeige in der Seitenleiste funktioniert wie im Video-Editor: Bild glätten, ein Histogramm mit Auto, Min und Max, Helligkeit, Kontrast und Zurücksetzen. Der Kymograph wird in Ihrem Browser aus seinen Rohintensitäten gezeichnet, in der Farbe des Kanals. Dieser Browser merkt sich Min, Max, Helligkeit und Kontrast pro Benutzer, Video und Kanal, getrennt von denen des Video-Editors, und Bild glätten für alle Kymographen; bis Sie sie ändern, umfassen Min und Max alle Intensitäten des Kymographen, von der dunkelsten bis zur hellsten, wie im Video-Editor. Sendet der Server keine Rohintensitäten, gibt es Min und Max nicht, und Helligkeit, Kontrast und Bild glätten wirken auf das Bild des Servers.',
        hide: 'Das Auge auf der Leiste und im Abschnitt Trajektorien (Taste T) blendet die Trajektorien aus, damit Sie den Kymographen darunter sehen; die Bänder geänderter Frames bleiben. Die Wahl eines Werkzeugs blendet sie wieder ein; Entf, Rückgängig und Wiederholen warten, solange sie ausgeblendet sind, da sie Linien ändern würden, die Sie nicht sehen. Dieser Browser merkt sich die Wahl.',
      },
      shortcutGroups: {
        tools: 'Werkzeuge',
        actions: 'Bearbeiten',
        view: 'Ansicht',
        navigation: 'Navigation',
      },
      shortcutsList: {
        select: 'Auswählen',
        draw: 'Trajektorie zeichnen oder verlängern',
        split: 'Teilen',
        merge: 'Verbinden',
        deleteTrajectory: 'Ausgewählte Trajektorie löschen',
        undo: 'Rückgängig',
        redo: 'Wiederholen',
        save: 'Speichern',
        finish: 'Zeichnen beenden',
        cancel: 'Zeichnen, Verbinden oder Schneiden abbrechen',
        deleteTool: 'Löschwerkzeug',
        cycleTools: 'Nächstes / vorheriges Werkzeug',
        zoom: 'Vergrößern / verkleinern, einpassen',
        toggleTrajectories: 'Trajektorien ein- oder ausblenden',
        help: 'Tastenkürzel',
        prevNext: 'Vorheriger / nächster Mikrotubulus',
      },
      saving: 'Speichern und Teilen',
      savingList: {
        perChannel:
          'Trajektorien werden pro Video, Mikrotubulus und Kanal gespeichert.',
        shared:
          'Ein gespeicherter Satz gehört zum Projekt: Der Eigentümer und alle, die die Freigabe angenommen haben, sehen und bearbeiten denselben Satz.',
        inFlight:
          'Speichern speichert den Stand, den Sie gespeichert haben. Eine Änderung oder ein Rückgängig während des Speicherns bleibt ungespeichert, und ein zweites Speichern wartet auf das erste.',
        conflict:
          'Hat jemand anderes denselben Kymographen nach Ihrem Öffnen gespeichert oder hat sich der Mikrotubulus im Video geändert, werden Ihr Speichern und Übernehmen abgelehnt und ein Neuladen angeboten; nichts wird überschrieben.',
        unsaved:
          'Ein Wechsel von Mikrotubulus, Kanal oder Seite mit ungespeicherten Änderungen fragt zuerst: Speichern und fortfahren, Änderungen verwerfen oder Abbrechen; auch das Schließen des Tabs fragt nach, auch solange ein Speichern den Server noch nicht erreicht hat.',
        revert:
          'Auf automatisch zurücksetzen löscht den gespeicherten Satz; der Kymograph kehrt zur automatischen Erkennung zurück.',
      },
      reviewNote: 'Wenn sich die Segmentierung ändert',
      reviewNoteText:
        'Jeder Tracking-Lauf gibt jedem Mikrotubulus eine neue trackId, und ein Lauf kann sich später wiederholen; jedes Mal folgen gespeicherte Bearbeitungen dem Mikrotubulus, dessen Polylinien in mindestens 90 % der Frames identisch sind. Hat sich seine Geometrie auf einigen Frames geändert (Frames, auf denen er fehlte, zählen mit), wird der Satz als Zu prüfen markiert, die geänderten Frames werden hervorgehoben und die Spalten neu skaliert, wenn sich seine Länge geändert hat; Übernehmen (oder Speichern) bestätigt das. Ohne Treffer wandern die Bearbeitungen in die Liste Verwaiste Bearbeitungen, wo Sie sie einem Mikrotubulus anhängen oder löschen. Kehrt ihr Mikrotubulus später zurück (seine Polylinien werden wiederhergestellt), lässt er sich in diesem Kanal erst speichern, wenn Sie sie ihm anhängen oder löschen. Während das Video segmentiert oder verfolgt wird, stehen dort auch Bearbeitungen, deren Mikrotubulus vorübergehend fehlt: Anhängen lassen sie sich erst, wenn das abgeschlossen ist, und meist finden sie ihren Mikrotubulus von selbst wieder. Bearbeitungen in der Liste Verwaiste Bearbeitungen werden nie exportiert.',
      projectPage: 'Kymographen auf der Projektseite',
      projectPageText:
        'Mikrotubuli-Projekte mit mindestens einem verfolgten Video zeigen einen Umschalter Frames / Kymographen. Die Wahl steht in der Adresse und wird pro Projekt in diesem Browser gemerkt. Jedes Video hat einen Abschnitt mit der Zahl seiner Frames, Mikrotubuli, bearbeiteten und zu prüfenden Mikrotubuli und einer Karte je Mikrotubulus, 30 auf einmal (Mehr anzeigen fügt die nächsten 30 hinzu); der Kanal wird einmal für das ganze Projekt gewählt. Die Mikrotubuli eines Videos werden geladen, wenn sein Abschnitt in die Nähe des Bildschirms kommt, ein Video nach dem anderen; bis dahin halten graue Platzhalterkarten seinen Platz frei. Vorschaubilder werden im Hintergrund gerendert, wenn sie zum ersten Mal gebraucht werden, und erscheinen ohne Neuladen; gespeicherte Trajektorien sind darauf eingezeichnet.',
      export: 'Export',
      exportList: {
        allTracks:
          'Der Export enthält jeden verfolgten Mikrotubulus, bis zu 300 pro Video (nicht verfolgte Videos: die Polylinien des ersten Frames, der welche hat, bis zu 60).',
        savedSets:
          'Ein gespeicherter Satz (auch einer, der zu prüfen ist) wird so exportiert, wie er gespeichert ist; die Geschwindigkeitsschwelle von 0,01 µm/s und die Mindestintensität gelten nur für die automatische Erkennung. Verwaiste Bearbeitungen werden nicht exportiert, ebenso wenig Bearbeitungen, deren Mikrotubulus nicht in der aktuellen Segmentierung ist (ein Video, das gerade erneut segmentiert oder verfolgt wird).',
        retrack:
          'Wird ein Video während des Exports neu verfolgt, fehlen darin die Mikrotubuli, die ihre Identität geändert haben, gespeicherte Bearbeitungen eingeschlossen: Exportieren Sie erneut.',
        measurement:
          'Der Export misst jede Trajektorie, gespeichert oder erkannt, mit Intensitätsbreite 5 und mit Linienbreite und Reduktion aus dem Dialog; die Tabelle im Editor verwendet die Einstellungen des Editors.',
        setChannels:
          'Ein Kanal, der nur exportiert wird, weil auf ihm ein Satz gespeichert wurde, listet nur die Mikrotubuli, die dort einen Satz haben.',
        columns:
          'Neue Spalten: trackId, source (auto, edited, manual) und set_status (auto, saved, needs_review); start_frame und end_frame sind echte Frame-Nummern ab 0.',
        frameSelection:
          'Bei verfolgten Videos entscheidet eine Frame-Auswahl nur, welche Videos exportiert werden; ihre Kymographen verwenden immer alle Frames. Intensitätsprofile behalten die Auswahl.',
        snr: 'Das SNR wird jetzt entlang jeder Trajektorie in ihrer eigenen Subpixel-Spalte gelesen, für erkannte und gespeicherte Trajektorien gleichermaßen, und ist daher nicht mit Exporten von vor dieser Änderung vergleichbar.',
      },
    },

    // Export
    exportFeatures: {
      title: 'Export',
      description:
        'Exporte laufen im Hintergrund und laden sich nach Fertigstellung selbst herunter. Pro Nutzer läuft jeweils einer; das Ergebnis ist ein einzelnes ZIP.',
      trackingWait:
        'Mikrotubuli- und Filopodien-Videos werden bildübergreifend verfolgt, sobald ihr letztes Einzelbild segmentiert ist; bei einem langen Video dauert das Minuten. Sobald eines seiner Einzelbilder segmentiert ist, wartet ein Export, der das Video umfasst, bis dessen Tracking abgeschlossen ist, und seine Fortschrittszeile sagt es; nach zwei Stunden bricht er ab und bittet um einen neuen Export. Die Projektseite listet diese Videos auf, solange sie warten. Ein Video, dessen Tracking fehlgeschlagen ist, wird ohne Track-IDs (und bei Mikrotubuli ohne Wachstumsraten) exportiert, und der Export sagt es.',
      packageContents: 'Was im Paket steckt',
      contents: {
        originalImages: {
          title: 'Originalbilder',
          description: 'Die von Ihnen hochgeladenen Dateien, unverändert.',
        },
        visualizations: {
          title: 'Visualisierungen',
          description:
            'Gerenderte Überlagerungen mit nummerierten Formen, in Farben, Linienstärken und Transparenz Ihrer Wahl.',
        },
        annotations: {
          title: 'Annotationen',
          description:
            'Maschinenlesbare Geometrie in den gewählten Formaten — bei Mikrotubuli-Projekten zusätzlich ImageJ- und CVAT-Dateien, die immer enthalten sind.',
        },
        metrics: {
          title: 'Messwerte',
          description:
            'Eine Arbeitsmappe, deren Blätter vom Projekttyp abhängen, als XLSX, CSV oder JSON.',
        },
      },
      annotationFormats: 'Annotationsformate',
      formats: {
        coco: 'COCO: das Standardformat für Detektions-Frameworks. Polygone mit Löchern werden als Lauflängenmasken exportiert.',
        yolo: 'YOLO: Begrenzungsrahmen, das Polygon steht in einer Kommentarzeile. Offene Polylinien lassen sich nicht darstellen und werden übersprungen.',
        json: 'Eigenes JSON: vollständige Koordinaten und Metadaten, bei Spermienprojekten mit Gruppierung je Zelle.',
        imagej:
          'ImageJ-RoiSet: ein ZIP, das sich direkt im ROI-Manager von Fiji öffnet, ein ROI je Filament und Schicht, eingefärbt nach Klasse oder Track. Nur Mikrotubuli-Projekte, immer enthalten.',
        cvat: 'CVAT 1.1: Polylinien mit ihrer Track-Identität als Attribut. Nur Mikrotubuli-Projekte, immer enthalten.',
      },
      calculatedMetrics: 'Messwerte je Projekttyp',
      metricsDescription:
        'Welche Arbeitsmappe Sie erhalten, hängt davon ab, was Sie messen:',
      metricsTable: {
        projectType: 'Projekttyp',
        sheet: 'Blatt und Inhalt',
        spheroid:
          'Polygon Metrics + Summary — Fläche, Umfang, Rundheit, Feret-Durchmesser, Solidität und mehr, eine Zeile je Form',
        spheroidInvasive:
          'Image Metrics — eine Zeile je Bild mit dem Anteil außerhalb des Kerns, dem Zerfallsindex, Kern- und Invasionsfläche sowie dem Dispersionspanel',
        wound:
          'Polygon Metrics + Summary + WoundTimeSeries — die Verschlusskurve mit eingebettetem Diagramm',
        sperm:
          'Sperm Metrics — Länge von Kopf, Mittelstück, Schwanz und gesamt, eine Zeile je Zelle. Jedes Bild wird mit seiner eigenen Pixelgröße umgerechnet (Spalte Pixel Size): Bei einem Olympus-cellSens-JPEG oder -TIFF wird sie beim Hochladen gelesen, der beim Export eingegebene Wert gilt für Bilder ohne eigene',
        microtubules:
          'Microtubule Metrics + Channel Totals + Track Growth — Länge, Intensität je Kanal und bei Videos die Änderung seit der vorigen Beobachtung desselben Mikrotubulus (px/Einzelbild und µm/min), eine Zeile je Einzelbild, Filament und Kanal; Track Growth gibt jedem verfolgten Mikrotubulus seine Wachstumsrate, eine an seine Länge über die Zeit angepasste Gerade (µm/min, mit R² und einer robusten Schätzung)',
        microcapsule:
          'Microcapsule Metrics + Summary — eine Zeile je vollständiger Kapsel; angeschnittene Kapseln entfallen',
        neurite:
          'neurite_metrics — Neurites (eine Zeile je primärem Neuriten) und Somas (eine Zeile je Zellkörper, mit Entwicklungsstadium), beide benötigen eine Pixelgröße; Intensity (Intensität von Somata und Neuriten auf jedem Kanal in rohen Kamerawerten, eine Zeile je Bild, Kanal und Klasse — ohne Pixelgröße; ein einfaches PNG oder JPG zählt als ein Kanal namens image); und ein README-Blatt',
      },
      scaleTitle: 'Pixelgröße und Einheiten',
      scaleText:
        'Geben Sie die Pixelgröße in Mikrometern an, dann werden alle Längen und Flächen umgerechnet. Das Feld wird aus der Kalibrierung der Datei vorbelegt, sofern vorhanden. Ohne brauchbaren Wert wird in Pixeln exportiert — prüfen Sie also die Einheiten in den Spaltenüberschriften.',
      howToExport: 'So exportieren Sie',
      exportSteps: {
        step1: 'Öffnen Sie das Projekt und klicken Sie auf Export',
        step2: 'Wählen Sie die einzuschließenden Bilder oder alle',
        step3:
          'Setzen Sie die Pixelgröße, wenn Sie Mikrometer möchten, und wählen Sie die Farben der Visualisierungen',
        step4: 'Haken Sie die benötigten Annotations- und Messwertformate an',
        step5: 'Starten Sie den Export — der Fortschritt wird live angezeigt',
        step6: 'Das ZIP lädt sich nach Fertigstellung selbst herunter',
      },
      exportNote: 'Eine fehlgeschlagene Teilstufe bricht den Export nicht ab.',
      exportNoteText:
        'Optionale Stufen enden mit einer Warnung, der Rest des Pakets entsteht trotzdem. Bei der Mikrotubuli-Intensität wird ein eingeschränkter Lauf zusätzlich im Paket selbst festgehalten — in metrics_status.json und am Anfang des Messwert-Leitfadens. Prüfen Sie das, bevor Sie sich auf ein Blatt verlassen.',
      flatFieldNote: 'Auf ungleichmäßige Ausleuchtung korrigierte Intensitäten',
      flatFieldNoteText:
        'Wurde ein Video beim Hochladen auf ungleichmäßige Ausleuchtung korrigiert, werden alle Intensitäten in Microtubule Metrics und in den Kymographentabellen, einschließlich des Hintergrunds, in den korrigierten Bildern gemessen, also in denen, die der Editor zeigt. Die Spalte flatFieldProfile (flat_field_profile in den Kymographentabellen) nennt das verwendete Profil und ist leer, wo nichts korrigiert wurde. Teilen Sie die Werte nicht noch einmal durch die Ausleuchtung. Die Spalte relativeIllumination in Microtubule Metrics gibt an, wie viel Licht jeder Mikrotubulus erhielt (1 = Durchschnitt des Bildes). Am dunklen Rand des Feldes bleiben die Intensitäten auch nach der Korrektur zu niedrig; lassen Sie daher vor einem Vergleich Zeilen unter 0,85 weg. Diese Grenze stammt aus fünf Messungen an einem einzigen Mikroskop: Prüfen Sie, dass Ihre Schlussfolgerung nicht von ihrem genauen Wert abhängt.',
    },

    // Automatisierte Assays
    automatedEssays: {
      title: 'Automatisierte Assays',
      description:
        'Ein Stapel-Assay für Mikrotubuli außerhalb des Projektsystems. Laden Sie einen Ordner mit Nikon-ND2-Aufnahmen von Vertiefungen hoch und erhalten Sie eine Zeile je Filament: Länge, Intensität entlang des Filaments und dessen lokaler Hintergrund.',
      howTo: 'Einen Stapel starten',
      steps: {
        step1:
          'Öffnen Sie Automatisierte Assays über das Menü unter Ihrem Profilbild',
        step2:
          'Ziehen Sie den Ordner mit den .nd2-Dateien auf die Seite oder nutzen Sie die Schaltfläche zur Ordnerauswahl',
        channels:
          'Wirft der Ordner Fragen zu seinen Kanälen auf, stellt ein Dialog sie direkt nach dem Hochladen; bis Sie antworten, läuft nichts. Ein Ordner ohne Fragen startet sofort. Kann der Server die Kanäle noch nicht lesen, sagt die Karte des Auftrags das, und der Lauf startet von selbst, oder die Karte bietet seine Fragen an, sobald er es kann',
        step3:
          'Warten Sie — Aufträge laufen nacheinander, und die Liste aktualisiert sich selbst, solange etwas läuft',
        step4:
          'Laden Sie das ZIP herunter, oder verarbeiten Sie dieselben Dateien mit „Erneut ausführen“ ohne zweites Hochladen. „Erneut ausführen“ liest den Ordner zuerst mit den Antworten, die der Auftrag schon hat; gibt es nichts weiter zu fragen, startet der Lauf sofort, sonst wird auf der Karte des Auftrags gefragt, und wenn die früheren Antworten nicht mehr passen, steht dort, warum',
      },
      results: 'Was Sie zurückbekommen',
      resultsList: {
        csv: 'results.csv — eine Zeile je Mikrotubulus des Hauptkanals mit Länge, Intensität entlang des Filaments und dessen Hintergrund. Ist der Fluoreszenzkanal eine kurze Zeitreihe, hat jeder Mikrotubulus eine Zeile je Bild (Spalte tirf_frame). Die Spalten 34–36 nennen den Kanal, aus dem die Intensitäten gelesen wurden, seinen Lösungskanal und dessen Datei',
        failures:
          'failures.csv — jede Vertiefung oder Position, die nicht erzeugt werden konnte, und warum. Sie wird immer geschrieben, auch wenn sie leer ist',
        focus:
          'focus_qc.csv — eine Zeile je Position mit einem Unschärfewert für den segmentierten und den gemessenen Kanal. results.csv trägt dasselbe Urteil je Filament',
        overlays:
          'Überlagerungsbilder je Position: eines prüft die Segmentierung gegen ihre eigene Eingabe, und je gemessenem Kanal eines das Messband gegen das Signal',
        annotations:
          'Eine JSON-Datei je Position mit den verfolgten Mittellinien und ihren Längen',
        perChannel:
          'results_<KEY>.csv — eine weitere Tabelle für jeden weiteren gemessenen Kanal, etwa results_TIRF_640.csv für TIRF 640, mit denselben Zeilen in derselben Reihenfolge wie results.csv. Jeder Kanal wird entlang derselben verfolgten Filamente gelesen und nimmt den Lösungskanal seiner eigenen Wellenlänge; seine Unschärfewerte stehen in focus_qc_<KEY>.csv',
        wells:
          'wells.csv — eine Zeile je Aufnahme eines Wells: seine Dateien, Positionen und Bilder, ein fehlender Kanal und, falls es nicht gemessen wurde, warum',
        runSettings:
          'run_settings.json — was den Lauf bestimmt hat: die Rolle jedes Kanals und wer sie festgelegt hat, welche Tabelle welchen Kanal enthält, und jeder Hinweis auf der Karte',
      },
      focusNote:
        'Die Unschärfe-Markierung ist ein Hinweis — nichts wird verworfen.',
      focusNoteText:
        'Sie misst, wie viel eines Bildes von Struktur eingenommen wird, die deutlich über dem Rauschen liegt; ein dicht bedecktes Feld kann daher auch unscharf bestehen. Sie irrt zugunsten des Behaltens, nicht des Verwerfens. Die Schwellen wurden an einer einzigen Aufnahme angepasst, daher wird eine andere Belichtung oder Kamera in der Spalte reason als out_of_calibration gemeldet — das ist eine Aussage über die Schwelle, nicht über Ihr Bild.',
      channelNote: 'IRM wird segmentiert, Fluoreszenz wird gemessen.',
      channelNoteText:
        'Das Modell wurde auf IRM trainiert, daher werden die Filamente dort verfolgt und jeder Fluoreszenzkanal entlang dieser Spuren gelesen. Wofür ein Kanal dient, ergibt sich aus seinem Namen, geprüft gegen die optische Konfiguration und den Lichtweg des Mikroskops; die Reihenfolge von Kanälen und Dateien entscheidet nichts. Klärt das nicht alles, fragt die Seite direkt nach dem Hochladen, bevor etwas läuft: nach der Rolle eines Kanals (ein Name wie New, oder TIRF 488 über den IRM-Lichtweg aufgenommen), welcher Kanal in results.csv kommt, welcher Lösungskanal zu einem gemessenen Kanal gehört, welche Aufnahme eines doppelt aufgenommenen Wells zählt und ob ein Well, dem ein Kanal fehlt, gemessen wird. Hat ein Lauf eine eigene Voreinstellung (die niedrigste Wellenlänge für results.csv, kein Lösungskanal), ist sie vorausgewählt und als Vorschlag markiert. Die Antworten werden mit dem Auftrag gespeichert und bei jedem erneuten Lauf verwendet, solange der Ordner sie noch annimmt; „Später beantworten“ lässt den Auftrag warten. Ein Well ohne IRM-Kanal oder ohne den Hauptkanal kann nur ausgelassen werden, da sich davon nichts messen ließe: Die Seite bietet nur das an, und die Karte des Laufs nennt jedes Well, das eine Antwort ausgelassen hat. Ein Lauf ohne Rückfrage, etwa einer, dessen Upload-Optionen die Kanäle benannt haben, meldet ein solches Well als nicht gemessen, statt es aus etwas anderem zu segmentieren. Ein Well kann eine Datei mit allen Kanälen sein oder eine Datei je Kanal — diese werden anhand der Well-Bezeichnung im Dateinamen zusammengeführt.',
      mainChannelNote:
        'Bei mehreren Fluoreszenzkanälen wählen Sie, welcher in results.csv kommt.',
      mainChannelNoteText:
        'Jeder Fluoreszenzkanal wird gemessen, jeder in eine eigene Tabelle. results.csv, die Tabelle, die bestehende Skripte lesen, enthält den Kanal, den Sie nach dem Hochladen wählen; vorausgewählt ist die niedrigste Wellenlänge (TIRF 488 vor TIRF 640), und die Karte des Laufs nennt ihn. Einen Lösungskanal einer anderen Wellenlänge bekommt ein gemessener Kanal nur durch Ihre Antwort: Hat der Ordner Lösungskanäle, aber keinen seiner Wellenlänge, fragt die Seite, welcher zu ihm gehört, mit „keiner“ als Vorschlag. Ohne einen bleibt seine Lösungsspalte leer, und die Karte sagt es.',
      retentionNote: 'Uploads werden aufgeräumt, Ergebnisse nicht.',
      retentionNoteText:
        'Eingabedateien werden nach jedem Lauf 30 Tage aufbewahrt, sodass sich jeder Lauf ohne erneutes Hochladen wiederholen lässt. Ein Lauf behält sie, bis Sie ihn löschen, wenn er einen aufgenommenen Kanal nicht gemessen hat, wegen eines Kanals ohne Rolle angehalten wurde oder ein Well nicht gemessen hat, aus welchem Grund auch immer. Das Ergebnis bleibt, bis Sie den Auftrag löschen. Ein Auftrag, der auf Antworten zu seinen Kanälen wartet, behält seine Dateien ebenfalls 30 Tage, gezählt ab dem Hochladen oder der letzten Antwort; bleibt er unbeantwortet, läuft er ab, und der Ordner muss erneut hochgeladen werden.',
      flatFieldNote:
        'Ungleichmäßige Ausleuchtung wird standardmäßig korrigiert.',
      flatFieldNoteText:
        'Ein TIRF-Feld ist an den Rändern dunkler, daher misst der Lauf die Ausleuchtung aus seinem eigenen Lösungskanal und teilt signal_minus_background und net_mean_intensity dadurch; die Spalte flat_field_profile nennt das Profil, alle anderen Spalten bleiben roh. Ein Kanal ohne verwendbaren Lösungskanal bleibt unkorrigiert, und die Laufkarte sagt das. Schalten Sie „Ungleichmäßige Ausleuchtung korrigieren“ auf der Upload-Seite aus, um einfache Differenzen zu erhalten; „Erneut ausführen“ behält die Wahl bei.',
    },

    // Segmenter
    segmenter: {
      title: 'Segmenter',
      description:
        'Ein eigenständiges Werkzeug zur Polygonannotation mit eigenen Datensätzen und einer eigenen Klassenpalette, getrennt von Projekten und vom Segmentierungseditor.',
      features: {
        datasets:
          'Legen Sie Datensätze an und laden Sie Einzelbilder hinein; sie sind nur für Sie sichtbar.',
        classes:
          'Definieren Sie eigene Klassen mit Namen und Farben. Beim Löschen einer Klasse bleiben ihre Polygone erhalten und verlieren nur die Zuordnung.',
        polygons:
          'Zeichnen, bearbeiten und löschen Sie geschlossene Polygone und weisen Sie ihnen Klassen zu. Überlappende Polygone werden vollständig unterstützt.',
        saving:
          'Gespeichert wird ausdrücklich — Schaltfläche oder Strg+S — und gesperrt, wenn die vorhandene Annotation nicht geladen werden konnte, damit eine leere Zeichenfläche niemals echte Arbeit überschreibt.',
      },
      scopeNote: 'Vorerst nur manuelle Annotation.',
      scopeNoteText:
        'Der Segmenter enthält noch kein maschinelles Lernen: keine Vorannotation, kein Active Learning, kein Export. Erreichbar ist er unter /segmenter.',
    },

    // Freigabe
    sharedProjects: {
      title: 'Freigabe und Zusammenarbeit',
      description:
        'Geben Sie ein Projekt per E-Mail oder Link an Kolleginnen und Kollegen frei. Nach dem Annehmen erscheint es in deren eigenem Dashboard.',
      sharingFeatures: 'Was die Freigabe erlaubt',
      features: {
        collaborative:
          'Gemeinsamer Zugriff: Mitarbeitende können ansehen, Annotationen bearbeiten, segmentieren, exportieren und das Projekt als geprüft markieren — aber nicht umbenennen und weder Typ noch Segmentierungsmodell ändern; das bleibt bei der Eigentümerin oder dem Eigentümer',
        emailInvite:
          'E-Mail-Einladungen: Die Freigabe wirkt unabhängig davon, ob die E-Mail ankommt — die Zustellung kann einige Minuten dauern',
        linkShare:
          'Link-Freigaben: Der Link bindet sich an denjenigen, der ihn annimmt, optional mit Ablaufdatum',
        revokeAccess: 'Jederzeit widerrufbar, mit sofortiger Wirkung',
        multipleCollaborators:
          'Beliebig viele Mitarbeitende, die das Projekt jeweils in ihre eigenen Ordner einsortieren',
      },
      howToShare: 'So geben Sie frei',
      shareSteps: {
        step1: 'Öffnen Sie das Projekt, das Sie freigeben möchten',
        step2: 'Klicken Sie in der Projektleiste auf Freigeben',
        step3: 'Geben Sie die E-Mail-Adresse ein oder erzeugen Sie einen Link',
        step4: 'Senden Sie die Einladung',
        step5:
          'Im selben Dialog verwalten oder widerrufen Sie Freigaben; jede zeigt ihren Status',
      },
      permissionsNote:
        'Die Freigabe dient der Zusammenarbeit, nicht nur dem Lesen.',
      permissionsNoteText:
        'Mitarbeitende können Annotationen ändern, und bei einem Video haben ihre Änderungen dieselben bildübergreifenden Folgen wie Ihre. Nur die Eigentümerin oder der Eigentümer kann ein Projekt umbenennen, seinen Typ ändern, es weitergeben oder löschen.',
    },

    // Public API
    publicApi: {
      title: 'Öffentliche API',
      intro:
        'Alles, was die Modelle in der App leisten, steht auch Skripten und anderen Programmen über eine versionierte HTTP-API zur Verfügung. Sie senden ein Bild und erhalten die Segmentierung im gewählten Format zurück. Es wird nichts gespeichert: Es entsteht kein Projekt, und das Bild wird nach dem Senden der Antwort verworfen.',
      keyHeading: 'Schlüssel erstellen',
      keyStep1: 'Öffnen Sie Einstellungen → API.',
      keyStep2:
        'Benennen Sie den Schlüssel, legen Sie optional ein Ablaufdatum fest und erstellen Sie ihn.',
      keyStep3:
        'Kopieren Sie ihn sofort. Gespeichert wird nur ein Hash des Schlüssels, er kann daher nicht erneut angezeigt werden.',
      keyNoteLabel: 'Der Schlüssel gehört nicht in die URL',
      keyNoteText:
        'Senden Sie den Schlüssel ausschließlich im Authorization-Header. Ein Schlüssel in einer URL wird abgelehnt und sollte widerrufen werden, da URLs in Protokollen landen.',
      requestHeading: 'Die erste Anfrage',
      requestText:
        'Listen Sie die Modelle auf und segmentieren Sie dann ein Bild:',
      formatsHeading: 'Ausgabeformate',
      formatsText: 'Wählen Sie eines über das Feld output_format:',
      formatCol: 'Format',
      formatWhatCol: 'Was Sie erhalten',
      formatJson:
        'Die Objekte als JSON: Polygone mit ihren Löchern oder Polylinien, in Bildpixeln. Der Standard.',
      formatCoco: 'COCO-Instanzannotationen.',
      formatMask:
        'Ein 16-Bit-Labelbild: Jedes Objekt hat einen eigenen Pixelwert, 0 ist der Hintergrund.',
      formatImagej: 'Eine RoiSet.zip für ImageJ / Fiji.',
      formatYolo:
        'YOLO-Segmentierungslabels in einer Zip-Datei. Nur für Polygonmodelle.',
      modelsHeading: 'Modelle und ihre Parameter',
      modelsText:
        'Alle dreizehn Modelle sind verfügbar. Nicht jedes Modell liest jeden Parameter: threshold und detect_holes gelten für einige Modelle und werden bei den übrigen abgelehnt. Fragen Sie daher GET /api/v1/models, was jedes Modell akzeptiert und zurückgibt.',
      depthNoteLabel: '16-Bit-Bilder',
      depthNoteText:
        'Das Mikrotubuli-Modell und beide Modelle für Neuriten/Somata verwenden ein 16-Bit-Bild in voller Tiefe. Für alle anderen Modelle wird ein 16-Bit-Bild zunächst auf 8 Bit gestreckt, und die Antwort weist in einer Warnung darauf hin.',
      jobsHeading: 'Größere Bilder und Stapel',
      jobsText:
        'Eine Anfrage an /segment hält die Verbindung offen, bis das Modell fertig ist. Für ein Bild über 4096 × 4096 Pixel oder für viele Bilder legen Sie mit POST /api/v1/jobs einen Job an: Der Upload antwortet sofort, Sie fragen den Job ab und holen das Ergebnis jedes Bildes, sobald es fertig ist — das Ausgabeformat wählen Sie erst dann. Ein Job nimmt bis zu 20 Bilder mit bis zu 8192 × 8192 Pixeln (4096 × 4096 beim Modell spheroid_disintegration) auf, und seine Ergebnisse werden 24 Stunden aufbewahrt.',
      limitsHeading: 'Grenzen',
      limit1: 'Bilder bis 4096 × 4096 Pixel und 64 MiB.',
      limit2:
        '120 Anfragen pro Minute und 2 laufende Segmentierungen pro Schlüssel.',
      limit3:
        'Ein Bild pro Anfrage. Videos, ND2-Dateien und Tracking gibt es nur in der App.',
      referenceHeading: 'Vollständige Referenz',
      referenceText:
        'Jedes Feld, jeder Fehler und jedes Beispiel steht in der interaktiven Referenz; das OpenAPI-Dokument beschreibt denselben Vertrag für Codegeneratoren.',
      referenceDocs: 'Interaktive Referenz',
      referenceOpenApi: 'OpenAPI-Dokument',
    },

    // Fehlerbehebung
    troubleshooting: {
      title: 'Fehlerbehebung',
      description:
        'Die Probleme, auf die man tatsächlich stößt, und woran sie liegen.',
      table: {
        symptom: 'Symptom',
        cause: 'Ursache und Abhilfe',
      },
      items: {
        uploadRejected: {
          symptom: 'Eine Datei wird schon vor dem Hochladen abgelehnt',
          cause:
            'Einzelbilder sind auf 20 MB begrenzt. Ein größeres TIFF gilt als Stapel und fällt unter die 100-GB-Grenze — außer einem einseitigen Farb-TIFF, das ein Bild bleibt (bis 512 MB). Kanalnamen mit mehr als 64 Zeichen werden abgelehnt — exportieren Sie mit kürzeren Bezeichnungen neu.',
        },
        darkFrames: {
          symptom: 'Bilder wirken fast schwarz',
          cause:
            'Daten mit hoher Bittiefe brauchen ein Fenster. Nutzen Sie die Regler Min und Max für diesen Kanal; jeder Kanal hat sein eigenes Fenster.',
        },
        noDetections: {
          symptom: 'Das Modell findet sehr wenig',
          cause:
            'Prüfen Sie zuerst Kontrast und Projekttyp — der Schwellwert lässt sich nirgends einstellen, jedes Modell verwendet den Wert, mit dem es validiert wurde. Erlaubt der Projekttyp eine Modellwahl, kann ein genaueres Modell helfen; folgen die Erkennungen nichts im Bild, wird der falsche Kanal segmentiert.',
        },
        wrongChannel: {
          symptom: 'Viele Formen, aber sie folgen nichts im Bild',
          cause:
            'Es wird der falsche Kanal segmentiert. Legen Sie die Segmentierungsquelle in der Kanalliste ausdrücklich fest; das Mikrotubuli-Modell funktioniert nur mit IRM.',
        },
        colorsChange: {
          symptom: 'Objektfarben wechseln zwischen Einzelbildern',
          cause:
            'Das bildübergreifende Tracking ist für diesen Container nicht durchgelaufen. Farben folgen der Track-Identität, ein ungetracktes Bild bekommt daher neue.',
        },
        exportSlow: {
          symptom: 'Ein Export bleibt bei 95 % stehen',
          cause:
            'Das ist die Kompressionsstufe. Bei einem großen Projekt, besonders mit Kymografen, dauert sie tatsächlich eine Weile.',
        },
        lostEdits: {
          symptom: 'Änderungen sind verschwunden',
          cause:
            'Der Wechsel zu einem anderen Bild speichert nicht, und eine erneute Segmentierung ersetzt die Segmentierung des Bildes. Drücken Sie Strg+S, bevor Sie weitergehen. Wurde ein Speichern abgelehnt, weil sich das Bild auf dem Server geändert hat, laden Sie es neu und wiederholen Sie die Änderung.',
        },
      },
      helpNote: 'Immer noch nicht gelöst?',
      helpNoteText:
        'Nutzen Sie die Feedback-Schaltfläche für einen Fehlerbericht oder Wunsch — er erreicht die Betreuer direkt.',
    },

    // Fußzeilennavigation
    footer: {
      backToHome: 'Zurück zur Startseite',
      backToTop: 'Nach oben',
    },
  },
  legal: {
    terms: {
      title: 'Nutzungsbedingungen',
      lastUpdated: 'Zuletzt aktualisiert: Januar 2025',
      disclaimer:
        'Durch die Nutzung von SpheroSeg stimmen Sie diesen Bedingungen zu. Bitte lesen Sie sie sorgfältig.',
      sections: {
        acceptance: {
          title: '1. Annahme der Bedingungen',
          content:
            'Durch den Zugriff auf oder die Nutzung von SpheroSeg ("der Dienst") stimmen Sie zu, an diese Nutzungsbedingungen ("Bedingungen") und alle anwendbaren Gesetze und Vorschriften gebunden zu sein. Wenn Sie mit diesen Bedingungen nicht einverstanden sind, ist Ihnen die Nutzung dieses Dienstes untersagt. Diese Bedingungen stellen eine rechtlich bindende Vereinbarung zwischen Ihnen und SpheroSeg dar.',
        },
        useLicense: {
          title: '2. Nutzungslizenz und Erlaubte Nutzung',
          content:
            'Die Berechtigung zur Nutzung von SpheroSeg wird gewährt für:',
          permittedUses: [
            'Persönliche, nicht-kommerzielle Forschungszwecke',
            'Akademische und Bildungsforschung',
            'Wissenschaftliche Publikationen und Studien',
            'Biomedizinische Forschung und Analyse',
          ],
          licenseNote:
            'Dies ist die Gewährung einer Lizenz, nicht eine Eigentumsübertragung. Sie dürfen den Dienst nicht für kommerzielle Zwecke ohne ausdrückliche schriftliche Zustimmung nutzen.',
        },
        dataUsage: {
          title: '3. Datennutzung und Maschinelles Lernen',
          importantTitle: 'Wichtig: Verwendung Ihrer Daten',
          importantContent:
            'Durch das Hochladen von Bildern und Daten zu SpheroSeg stimmen Sie zu, dass wir diese Daten verwenden, um unsere maschinellen Lernmodelle für bessere Segmentierungsgenauigkeit zu verbessern und zu trainieren.',
          ownershipTitle: 'Dateneigentum:',
          ownershipContent:
            'Sie behalten das Eigentum an allen Daten, die Sie zu SpheroSeg hochladen. Durch die Nutzung unseres Dienstes gewähren Sie uns jedoch die Berechtigung zu:',
          permissions: [
            'Verarbeitung Ihrer Bilder für Segmentierungsanalyse',
            'Verwendung hochgeladener Daten (in anonymisierter Form) zur Verbesserung unserer ML-Algorithmen',
            'Verbesserung der Modellgenauigkeit durch kontinuierliches Lernen',
            'Entwicklung neuer Funktionen und Segmentierungsfähigkeiten',
          ],
          protectionNote:
            'Alle für ML-Training verwendeten Daten werden anonymisiert und von identifizierenden Informationen befreit. Wir teilen Ihre Rohdaten nicht ohne ausdrückliche Zustimmung mit Dritten.',
        },
        userResponsibilities: {
          title: '4. Benutzerpflichten',
          content: 'Sie verpflichten sich:',
          responsibilities: [
            'Den Dienst nur für rechtmäßige Zwecke zu nutzen',
            'Rechte des geistigen Eigentums zu respektieren',
            'Nicht zu versuchen, den Dienst rückzuentwickeln oder zu kompromittieren',
            'Bei der Kontoerstellung genaue Informationen anzugeben',
            'Die Sicherheit Ihrer Kontoanmeldedaten zu wahren',
          ],
        },
        serviceAvailability: {
          title: '5. Dienstverfügbarkeit und Einschränkungen',
          content:
            'Obwohl wir uns bemühen, kontinuierliche Dienstverfügbarkeit aufrechtzuerhalten, wird SpheroSeg "wie besehen" ohne Garantien jeglicher Art bereitgestellt. Wir garantieren keinen ununterbrochenen Zugang, und der Dienst kann Wartung, Updates oder vorübergehender Nichtverfügbarkeit unterliegen.',
        },
        limitationLiability: {
          title: '6. Haftungsbeschränkung',
          content:
            'In keinem Fall haften SpheroSeg, seine Entwickler oder verbundene Unternehmen für indirekte, zufällige, besondere, Folge- oder Strafschäden, einschließlich, aber nicht beschränkt auf Datenverlust, Gewinne oder Geschäftsmöglichkeiten, die aus Ihrer Nutzung des Dienstes entstehen.',
        },
        privacy: {
          title: '7. Datenschutz und Datenschutz',
          content:
            'Ihre Privatsphäre ist uns wichtig. Bitte lesen Sie unsere Datenschutzrichtlinie, die regelt, wie wir Ihre persönlichen Informationen und Forschungsdaten sammeln, verwenden und schützen.',
        },
        changes: {
          title: '8. Änderungen der Bedingungen',
          content:
            'Wir behalten uns das Recht vor, diese Bedingungen jederzeit zu ändern. Änderungen werden sofort nach Veröffentlichung wirksam. Ihre weitere Nutzung des Dienstes stellt die Annahme der geänderten Bedingungen dar.',
        },
        termination: {
          title: '9. Kündigung',
          content:
            'Jede Partei kann diese Vereinbarung jederzeit kündigen. Nach Kündigung erlischt Ihr Recht auf Zugang zum Dienst sofort, obwohl diese Bedingungen bezüglich der vorherigen Nutzung in Kraft bleiben.',
        },
        governingLaw: {
          title: '10. Anwendbares Recht',
          content:
            'Diese Bedingungen unterliegen und werden in Übereinstimmung mit geltendem Recht ausgelegt. Alle Streitigkeiten werden durch bindende Schiedsgerichtsbarkeit oder vor zuständigen Gerichten beigelegt.',
        },
      },
      contact: {
        title: 'Kontaktinformationen:',
        content:
          'Wenn Sie Fragen zu diesen Bedingungen haben, kontaktieren Sie uns bitte unter prusek@utia.cas.cz',
      },
      navigation: {
        backToHome: 'Zurück zur Startseite',
        privacyPolicy: 'Datenschutzrichtlinie',
      },
    },
    privacy: {
      title: 'Datenschutzrichtlinie',
      lastUpdated: 'Zuletzt aktualisiert: Januar 2025',
      disclaimer:
        'Ihre Privatsphäre ist uns wichtig. Diese Richtlinie erklärt, wie wir Ihre Daten sammeln, verwenden und schützen.',
      sections: {
        introduction: {
          title: '1. Einführung',
          content:
            'Diese Datenschutzrichtlinie erklärt, wie SpheroSeg ("wir", "uns", "unser") Ihre Informationen sammelt, verwendet, schützt und teilt, wenn Sie unsere Plattform für Mikroskopie-Segmentierung und -Analyse nutzen. Durch die Nutzung unseres Dienstes stimmen Sie den in dieser Richtlinie beschriebenen Datenpraktiken zu.',
        },
        informationCollected: {
          title: '2. Informationen, die Wir Sammeln',
          content:
            'Wir sammeln Informationen, die Sie uns direkt bereitstellen, wenn Sie ein Konto erstellen, Bilder hochladen, Projekte erstellen und mit unseren Diensten interagieren.',
          personalInfo: {
            title: '2.1 Persönliche Informationen',
            items: [
              'Name und E-Mail-Adresse',
              'Institutionelle oder organisatorische Zugehörigkeit',
              'Kontoanmeldedaten und Präferenzen',
              'Kontaktinformationen für Support-Anfragen',
            ],
          },
          researchData: {
            title: '2.2 Forschungsdaten und Bilder',
            ownershipTitle: 'Ihre Forschungsdaten',
            ownershipContent:
              'Sie behalten das vollständige Eigentum an allen Bildern und Forschungsdaten, die Sie zu SpheroSeg hochladen. Wir beanspruchen niemals das Eigentum an Ihren Inhalten.',
            items: [
              'Bilder, die Sie zur Analyse hochladen',
              'Projekt-Metadaten und Einstellungen',
              'Segmentierungsergebnisse und Annotationen',
              'Analyseparameter und benutzerdefinierte Konfigurationen',
            ],
          },
          usageInfo: {
            title: '2.3 Nutzungsinformationen',
            items: [
              'Protokolldaten und Zugriffszeitstempel',
              'Geräteinformationen und Browser-Typ',
              'Nutzungsmuster und Feature-Interaktionen',
              'Leistungsmetriken und Fehlerberichte',
            ],
          },
        },
        mlTraining: {
          title: '3. Maschinelles Lernen und Datenverbesserung',
          importantTitle: 'Wichtig: Verwendung Ihrer Daten für KI-Training',
          importantIntro:
            'Um unsere Segmentierungsalgorithmen kontinuierlich zu verbessern, können wir hochgeladene Bilder und Daten verwenden, um unsere maschinellen Lernmodelle zu trainieren und zu verbessern.',
          controlTitle: 'Sie haben vollständige Kontrolle über Ihre Daten:',
          controlContent:
            'Bei der Kontoerstellung können Sie wählen, ob Sie die Verwendung Ihrer Daten für ML-Training zulassen. Sie können diese Präferenzen jederzeit ändern.',
          manageTitle: 'Um Ihre Zustimmung zu verwalten:',
          manageContent:
            'Gehen Sie zu Einstellungen → Datenschutz-Tab in Ihrem Dashboard. Dort können Sie die ML-Training-Zustimmung aktivieren oder deaktivieren und spezifische Zwecke (Algorithmusverbesserung, Feature-Entwicklung) wählen, für die Ihre Daten verwendet werden können.',
          howWeUse: {
            title: 'Wie Wir Ihre Daten für ML Verwenden:',
            items: [
              'Modelltraining: Bilder werden verwendet, um Segmentierungsalgorithmen für bessere Genauigkeit zu trainieren',
              'Algorithmusverbesserung: Ihre Segmentierungskorrekturen helfen, die automatische Erkennung zu verbessern',
              'Feature-Entwicklung: Nutzungsmuster leiten die Entwicklung neuer Analysewerkzeuge',
              'Qualitätssicherung: Daten helfen, neue Modellversionen zu validieren und zu testen',
            ],
          },
          protection: {
            title: 'Datenschutz im ML-Training:',
            items: [
              'Anonymisierung: Alle Daten werden vor der Verwendung im ML-Training anonymisiert',
              'Metadaten-Entfernung: Persönliche und institutionelle identifizierende Informationen werden entfernt',
              'Sichere Verarbeitung: Training erfolgt in sicheren, isolierten Umgebungen',
              'Keine Rohdatenverteilung: Ihre ursprünglichen Bilder werden niemals mit Dritten geteilt',
            ],
          },
        },
        howWeUse: {
          title: '4. Wie Wir Ihre Informationen Verwenden',
          content: 'Wir verwenden gesammelte Informationen für:',
          purposes: [
            'Bereitstellung und Wartung von Segmentierungsdiensten',
            'Verarbeitung Ihrer Bilder und Generierung von Analyseergebnissen',
            'Verbesserung unserer Algorithmen und Entwicklung neuer Funktionen',
            'Kommunikation mit Ihnen über Ihr Konto und Updates',
            'Bereitstellung technischer Unterstützung und Fehlerbehebung',
            'Erfüllung rechtlicher Verpflichtungen und Schutz unserer Rechte',
          ],
        },
        dataSecurity: {
          title: '5. Datensicherheit und -schutz',
          content:
            'Wir implementieren robuste Sicherheitsmaßnahmen einschließlich:',
          measures: [
            'Verschlüsselung von Daten in Transit und Ruhe',
            'Regelmäßige Sicherheitsaudits und Schwachstellenbewertungen',
            'Zugriffskontrollen und Authentifizierungssysteme',
            'Sichere Backup- und Disaster-Recovery-Verfahren',
            'Mitarbeitersicherheitsschulung und Zugriffsbeschränkungen',
          ],
        },
        dataSharing: {
          title: '6. Datenaustausch und Dritte',
          noSaleStatement:
            'Wir verkaufen Ihre persönlichen Informationen oder Forschungsdaten nicht.',
          sharingContent:
            'Wir können Informationen nur unter diesen begrenzten Umständen teilen:',
          circumstances: [
            'Mit Ihrer ausdrücklichen Zustimmung',
            'Zur Erfüllung rechtlicher Verpflichtungen oder Gerichtsbeschlüsse',
            'Mit vertrauenswürdigen Dienstleistern, die beim Betrieb unserer Plattform helfen (unter strengen Vertraulichkeitsvereinbarungen)',
            'Zum Schutz unserer Rechte, Sicherheit oder Eigentum',
            'In anonymisierter, aggregierter Form für Forschungsveröffentlichungen (mit Ihrer Zustimmung)',
          ],
        },
        privacyRights: {
          title: '7. Ihre Datenschutzrechte und Wahlmöglichkeiten',
          content: 'Sie haben das Recht auf:',
          rights: [
            'Zugang: Kopien Ihrer persönlichen Daten und Forschungsinhalte anfordern',
            'Berichtigung: Ungenaue Informationen aktualisieren oder korrigieren',
            'Löschung: Löschung Ihres Kontos und zugehöriger Daten anfordern',
            'Portabilität: Ihre Daten in einem maschinenlesbaren Format exportieren',
            'Opt-out: Ausschluss vom ML-Training anfordern. Hinweis: Dies kann folgende Funktionen einschränken: automatische Segmentierungsgenauigkeit, personalisierte Modellempfehlungen, adaptive Schwellenwertvorschläge, Batch-Verarbeitungsoptimierungen und zukünftige KI-gestützte Verbesserungen. Kontaktieren Sie den Support für spezifische Auswirkungen auf Ihr Konto.',
            'Einschränkung: Begrenzen, wie wir Ihre Informationen verarbeiten',
          ],
          contactNote:
            'Um diese Rechte auszuüben, kontaktieren Sie uns unter prusek@utia.cas.cz. Wir werden innerhalb von 30 Tagen antworten.',
        },
        dataRetention: {
          title: '8. Datenspeicherung',
          content:
            'Wir unterscheiden zwischen persönlichen Daten und ML-Trainingsdaten:',
          categories: [
            'Persönliche/Kontodaten: Alle persönlichen Identifikatoren, Profilinformationen, Kontoeinstellungen und Transaktionshistorie werden innerhalb von 90 Tagen nach Kontoschluss dauerhaft gelöscht.',
            'Forschungsdaten: Ursprüngliche Bilder und Projektdaten, die mit Ihrem Konto verknüpft sind, werden innerhalb von 90 Tagen nach Kontoschluss gelöscht.',
            'ML-Trainingsdaten: Für ML-Training verwendete Daten werden zunächst anonymisiert/pseudonymisiert, um alle persönlichen Identifikatoren zu entfernen. Diese anonymisierten Daten können unbegrenzt aufbewahrt werden, um Modellverbesserungen zu bewahren, es sei denn, Sie schließen sich spezifisch vom ML-Training aus oder fordern vollständige Löschung an.',
            'Opt-out-Optionen: Sie können vollständige Löschung aller Daten, einschließlich anonymisierter ML-Trainingsdaten, durch Kontaktierung von prusek@utia.cas.cz anfordern. Die Bearbeitungszeit beträgt typischerweise 30 Tage.',
          ],
        },
        internationalTransfers: {
          title: '9. Internationale Datenübertragungen',
          content:
            'Ihre Daten können in anderen Ländern als Ihrem eigenen verarbeitet werden. Wir sorgen für angemessene Schutzmaßnahmen und Schutz für internationale Übertragungen, einschließlich standardisierter Vertragsklauseln und Angemessenheitsentscheidungen.',
        },
        childrensPrivacy: {
          title: '10. Kinderdatenschutz',
          content:
            'Unser Dienst ist für Forscher bestimmt und richtet sich nicht an Kinder unter 16 Jahren. Wir sammeln wissentlich keine persönlichen Informationen von Kindern unter 16 Jahren. Wenn wir eine solche Sammlung entdecken, werden wir die Informationen umgehend löschen.',
        },
        policyChanges: {
          title: '11. Änderungen an Dieser Richtlinie',
          content:
            'Wir können diese Datenschutzrichtlinie aktualisieren, um Änderungen in unseren Praktiken oder rechtlichen Anforderungen widerzuspiegeln. Wir werden Sie über wesentliche Änderungen per E-Mail oder prominenten Hinweis auf unserer Website informieren. Fortgesetzte Nutzung stellt Annahme aktualisierter Bedingungen dar.',
        },
        contact: {
          title: '12. Kontaktinformationen',
          dpo: 'Datenschutzbeauftragter: prusek@utia.cas.cz',
          general: 'Allgemeine Anfragen: prusek@utia.cas.cz',
          postal: 'Postadresse:',
          address: {
            line1: 'ÚTIA AV ČR',
            line2: 'Pod Vodárenskou věží 4',
            line3: '182 08 Prag 8',
            line4: 'Tschechische Republik',
          },
        },
      },
      navigation: {
        backToHome: 'Zurück zur Startseite',
        termsOfService: 'Nutzungsbedingungen',
      },
    },
  },
  contextMenu: {
    propagateToImages: 'Auf andere Bilder übertragen…',
    propagateSelectedToImages:
      'Ausgewählte ({{count}}) auf andere Bilder übertragen…',
    propagateSelectedTracks: 'Ausgewählte Mikrotubuli übertragen ({{count}})',
    confirmPropagateSelected: '{{count}} ausgewählte Mikrotubuli übertragen?',
    propagateSelectedDescription:
      'Dies überschreibt die Form von {{count}} ausgewählten Mikrotubuli in allen folgenden Frames des Videos. Dies kann nicht rückgängig gemacht werden.',
    propagateTrack: 'In folgende Frames übertragen',
    removeSomaAssignment: 'Aus {{soma}} entfernen',
    confirmPropagateTrack: 'In folgende Frames übertragen?',
    propagateTrackDescription:
      'Dies überschreibt die Form dieses Mikrotubulus in allen folgenden Frames des Videos. Dies kann nicht rückgängig gemacht werden.',
    deleteTrack: 'Ganzen Track löschen',
    confirmDeleteTrack: 'Den gesamten Mikrotubulus-Track löschen?',
    deleteTrackDescription:
      'Dies entfernt diesen Mikrotubulus aus allen {{count}} Frames des Videos. Dies kann nicht rückgängig gemacht werden.',
    deleteMicrotubule: 'Mikrotubulus löschen…',
    deleteSelected: '{{count}} Mikrotubuli löschen…',
    confirmDeleteSelected: '{{count}} Mikrotubuli löschen?',
    deleteSelectedDescription:
      'Entfernt alle {{count}} ausgewählten Mikrotubuli. Kann nicht rückgängig gemacht werden.',
    confirmDeleteScopeSelected: '{{count}} Mikrotubuli löschen?',
    confirmDeleteScope: 'Diesen Mikrotubulus löschen?',
    deleteScopeDescription:
      'Dieser Mikrotubulus wird über das gesamte Video verfolgt. Nur aus dem aktuellen Frame löschen oder aus allen Frames? Dies kann nicht rückgängig gemacht werden.',
    deleteScopeSelectedDescription:
      'Die ausgewählten Mikrotubuli werden über das gesamte Video verfolgt. Nur aus dem aktuellen Frame löschen oder aus allen Frames? Dies kann nicht rückgängig gemacht werden.',
    deleteScopeThisFrame: 'Nur dieser Frame',
    deleteScopeAllFrames: 'Alle Frames',
    deleteScopeAllFramesCount: 'Alle {{count}} Frames',
    editPolygon: 'Polygon bearbeiten',
    splitPolygon: 'Polygon teilen',
    deletePolygon: 'Polygon löschen',
    confirmDeletePolygon:
      'Sind Sie sicher, dass Sie dieses Polygon löschen möchten?',
    deletePolygonDescription:
      'Diese Aktion ist unumkehrbar. Das Polygon wird dauerhaft aus der Segmentierung entfernt.',
    duplicateVertex: 'Eckpunkt duplizieren',
    deleteVertex: 'Eckpunkt löschen',
    editPolyline: 'Polylinie bearbeiten',
    deletePolyline: 'Polylinie löschen',
  },
  websocket: {
    reconnecting: 'Verbinde erneut mit Server...',
    reconnected: 'Verbindung zum Server wiederhergestellt',
    connected: 'Mit Echtzeit-Updates verbunden',
    disconnected: 'Von Echtzeit-Updates getrennt',
  },
  metrics: {
    info: 'Metriken werden nur für externe Polygone ausgewertet. Flächen interner Polygone (Löcher) werden automatisch von den entsprechenden externen Polygonen abgezogen.',
    area: 'Fläche',
    perimeter: 'Umfang',
    equivalentDiameter: 'Äquivalenter Durchmesser',
    circularity: 'Zirkularität',
    feretMax: 'Feret Maximum',
    feretMin: 'Feret Minimum',
    compactness: 'Kompaktheit',
    convexity: 'Konvexität',
    solidity: 'Festigkeit',
    sphericity: 'Sphärizität',
    feretAspectRatio: 'Feret-Seitenverhältnis',
    disintegrationIndex: 'Zerfallsindex',
    wassersteinW1: 'Wasserstein W1',
    referenceMode: 'Referenzmodus',
    totalSpheroidArea: 'Gesamtfläche der Sphäroide',
    coreArea: 'Kernfläche',
    invasionArea: 'Invasionsfläche',
    noPolygonsFound: 'Keine Polygone zur Analyse gefunden',
  },
  keyboardShortcuts: {
    title: 'Tastaturkürzel',
    buttonLabel: 'Kürzel',
    viewMode: 'Ansichtsmodus',
    editVertices: 'Eckpunkt-Bearbeitungsmodus',
    addPoints: 'Punkte-Hinzufügen-Modus',
    createPolygon: 'Neues Polygon erstellen',
    sliceMode: 'Schnittmodus',
    deleteMode: 'Löschmodus',
    holdToAutoAdd: 'Halten für automatisches Hinzufügen von Punkten',
    undo: 'Rückgängig',
    redo: 'Wiederholen',
    deleteSelected: 'Ausgewähltes Polygon löschen',
    cancelOperation: 'Aktuelle Operation abbrechen',
    zoomIn: 'Hineinzoomen',
    zoomOut: 'Herauszoomen',
    resetView: 'Ansicht zurücksetzen',
    helperText:
      'Diese Kürzel funktionieren im Segmentierungseditor für schnellere und bequemere Arbeit.',
  },
  accessibility: {
    toggleSidebar: 'Seitenleiste umschalten',
    toggleMenu: 'Menü umschalten',
    selectLanguage: 'Sprache auswählen',
    selectTheme: 'Theme auswählen',
    breadcrumb: 'Brotkrümel-Navigation',
    pagination: 'Seitennummerierung',
    close: 'Schließen',
    more: 'Mehr',
    goToPreviousPage: 'Zur vorherigen Seite gehen',
    goToNextPage: 'Zur nächsten Seite gehen',
    previousPage: 'Vorherige',
    nextPage: 'Nächste',
    morePages: 'Weitere Seiten',
    previousSlide: 'Vorherige Folie',
    nextSlide: 'Nächste Folie',
    gridView: 'Rasteransicht',
    listView: 'Listenansicht',
  },
  sharing: {
    processingInvitation: 'Einladung wird verarbeitet...',
    share: 'Teilen',
    shared: 'Geteilt',
    shareProject: 'Projekt teilen',
    shareDescription:
      'Projekt "{{title}}" mit Kollegen und Mitarbeitern teilen',
    shareByEmail: 'Per E-Mail teilen',
    shareByLink: 'Per Link teilen',
    emailAddress: 'E-Mail-Adresse',
    enterEmailPlaceholder: 'E-Mail-Adresse eingeben',
    sendInvitation: 'Einladung senden',
    sending: 'Wird gesendet...',
    emailSent: 'E-Mail-Einladung gesendet!',
    emailRequired: 'E-Mail-Adresse ist erforderlich',
    emailShareFailed: 'Fehler beim Senden der E-Mail-Einladung',
    linkExpiry: 'Link-Ablauf',
    neverExpires: 'Läuft nie ab',
    hours: 'Stunden',
    days: 'Tage',
    generateLink: 'Link generieren',
    linkCopied: 'Link in die Zwischenablage kopiert!',
    sharedWithYou: 'Mit Ihnen geteilt',
    sharedBy: 'Geteilt von:',
    sharedProjects: 'Geteilte Projekte',
    noSharedProjects: 'Es wurden keine Projekte mit Ihnen geteilt',
    removeFromShared: 'Aus Geteilten entfernen',
    acceptInvitation: 'Einladung annehmen',
    invitationAccepted:
      'Einladung angenommen! Das Projekt wurde zu Ihrem Dashboard hinzugefügt.',
    generating: 'Generiere...',
    linkGenerated: 'Freigabe-Link erstellt!',
    linkCopyFailed: 'Link konnte nicht kopiert werden',
    linkShareFailed: 'Freigabe-Link konnte nicht generiert werden',
    emailInvitations: 'E-Mail-Einladungen',
    shareLinks: 'Freigabe-Links',
    shareRevoked: 'Freigabe wurde widerrufen',
    acceptedUsers: 'Akzeptierte Benutzer',
    pendingInvitations: 'Ausstehende Einladungen',
    joinedViaLink: 'Über Link beigetreten',
    activeShareLinks: 'Aktive Freigabe-Links',
    joinedOn: 'Beigetreten am',
    sentOn: 'Gesendet am',
    joinedViaLinkOn: 'Beigetreten am',
    resendInvitation: 'Einladung erneut senden',
    invitationResent: 'Einladung erfolgreich erneut gesendet',
    resendFailed: 'Erneutes Senden der Einladung fehlgeschlagen',
    revokeAccess: 'Zugriff widerrufen',
    cancelInvitation: 'Einladung stornieren',
    revokeShareFailed: 'Widerrufen der Freigabe fehlgeschlagen',
    failedToLoadShares: 'Laden der Freigaben fehlgeschlagen',
    status: {
      pending: 'Ausstehend',
      accepted: 'Akzeptiert',
      revoked: 'Widerrufen',
    },
    invitationExpired: 'Diese Einladung ist abgelaufen',
    invitationInvalid: 'Ungültige Einladung',
    loginToAccept: 'Bitte melden Sie sich an, um diese Einladung anzunehmen',
    accepting: 'Akzeptiere',
    redirectingToProject: 'Weiterleitung zum Projekt',
    invitedEmail: 'Eingeladene E-Mail',
    loadingShare: 'Lade Freigabeinformationen...',
    projectSharedBy: 'Projekt geteilt von',
    signInRequired: 'Anmeldung erforderlich',
    signInToAccept: 'Bitte melden Sie sich an, um diese Einladung anzunehmen',
    signInButton: 'Anmelden',
    goToProject: 'Zum Projekt',
    backToHome: 'Zurück zur Startseite',
    acceptFailed: 'Annahme der Einladung fehlgeschlagen',
    differentEmail: 'Diese Einladung ist für eine andere E-Mail-Adresse',
  },
  error: 'Fehler',
  segmentationEditor: {
    reloadingSegmentation: 'Segmentierung wird neu geladen...',
    loadingFrame: 'Frame wird geladen...',
    segmenting: 'Segmentierung läuft...',
    waitingInQueue: 'Warten in der Warteschlange...',
    retryingLoad: 'Ladeprobleme. Neuer Versuch...',
    error: {
      title: 'Segmentierungsfehler',
      description:
        'Beim Laden der Segmentierungsdaten ist ein Fehler aufgetreten. Dies könnte auf Netzwerkprobleme oder Serverprobleme zurückzuführen sein.',
      errorDetails: 'Fehlerdetails',
      tryAgain: 'Erneut versuchen',
      unsavedChanges: 'Ungespeicherte Änderungen',
      imageLoadFailed:
        'Bild konnte nicht geladen werden. Bitte aktualisieren Sie die Seite und versuchen Sie es erneut.',
    },
    export: {
      exportAllMetrics: 'Alle Metriken als XLSX exportieren',
      exportUnavailable: 'Export nicht verfügbar',
      loading: 'Laden...',
    },
  },
  footer: {
    appName: 'SpheroSeg',
    description:
      'Plattform für Segmentierung und Analyse mikroskopischer Aufnahmen für biomedizinische Forscher — Sphäroide, Wundheilung, Spermien, Mikrokapseln, Mikrotubuli und Neuronen, mit KI-gestützten Werkzeugen vom Bild bis zur Messung.',
    contact: 'Kontakt',
    institution: 'Institution',
    institutionName: 'ÚTIA AV ČR',
    address: 'Adresse',
    addressText: 'Pod Vodárenskou věží 4, 182 08 Prag 8',
    resources: 'Ressourcen',
    documentation: 'Dokumentation',
    features: 'Funktionen',
    tutorials: 'Tutorials',
    research: 'Forschung',
    legal: 'Rechtliches',
    termsOfService: 'Nutzungsbedingungen',
    privacyPolicy: 'Datenschutzrichtlinie',
    contactUs: 'Kontaktieren Sie uns',
    developedAt: 'Entwickelt am',
    designBy: 'Design von',
  },
  filopodiaTracks: {
    title: 'Tracks',
    resetHint: 'Track-Ansicht zurücksetzen',
    trails: 'Spuren',
    tail: 'Frames zurück',
    head: 'Frames voraus',
    width: 'Spurbreite',
    hideEnded: 'Spuren beendeter Tracks ausblenden',
    anchor: 'Verfolgen',
    anchorTip: 'Spitze',
    anchorMiddle: 'Mitte',
    numbers: 'Track-Nummern',
    fill: 'Füllung der Umrisse',
    colorBy: 'Einfärben nach',
    colorTrack: 'Track',
    colorLength: 'Länge',
    colorDuration: 'Dauer',
    frames: '{{count}} Fr.',
    minFrames: 'Kürzester Track (Frames)',
    onlySelected: 'Nur den ausgewählten Track',
    loadFailed: 'Die Tracks konnten nicht geladen werden.',
    refreshFailed:
      'Die Tracks konnten nicht neu geladen werden. Angezeigt wird ihr letzter bekannter Stand.',
    empty:
      'Noch keine Tracks. Sie erscheinen, sobald alle Frames segmentiert sind und das Tracking des Videos abgeschlossen ist.',
    sort: 'Sortieren nach',
    sortNumber: 'Nummer',
    sortStart: 'Erstem Frame',
    sortDuration: 'Dauer',
    sortLength: 'Mittlerer Länge',
    rowHint:
      '{{id}}, Frames {{from}}–{{to}}. Klicken wählt den Track aus, ein Klick auf seine Zeitleiste springt zu diesem Frame.',
    untracked: 'Umrisse ohne Track in diesem Video: {{count}}.',
    selected: 'Track {{number}}',
    goFirst: 'Zu seinem ersten Frame',
    goLast: 'Zu seinem letzten Frame',
    deselect: 'Auswahl aufheben',
    detailFrames: 'Frames',
    detailMissing: 'Fehlende Frames',
    detailLength: 'Mittlere Länge (Min.–Max.)',
    detailNow: 'Länge in diesem Frame',
    estimate:
      'Die Längen sind aus den gespeicherten Umrissen geschätzt und dienen der Ansicht. Für Messungen den Export verwenden.',
  },
  microtubule: {
    instancePanel: 'Mikrotubuli-Instanzen',
    instance: 'Mikrotubulus',
    hideInstance: 'Mikrotubulus ausblenden',
    showInstance: 'Mikrotubulus einblenden',
    renameInstance: 'Mikrotubulus umbenennen',
    hideAll: 'Alle ausblenden',
    showAll: 'Alle einblenden',
    type: {
      set: 'Typ festlegen',
      setForSelected: 'Typ für {{count}} ausgewählte festlegen',
      none: 'Keiner',
      newLabel: 'Neues Label…',
      renameLabel: 'Label umbenennen',
      deleteLabel: 'Label löschen',
      manageLabels: 'Typ-Labels',
      labelName: 'Name',
      labelNamePlaceholder: 'z. B. Alpha-Tubulin',
      labelColor: 'Farbe',
      labelDialogDescription:
        'Benennen Sie den Tubulin-Typ und wählen Sie eine Farbe.',
      updated: 'Mikrotubulus-Typ aktualisiert',
      updateFailed: 'Mikrotubulus-Typ konnte nicht aktualisiert werden',
      createFailed: 'Label konnte nicht erstellt werden',
      renameFailed: 'Label konnte nicht umbenannt werden',
      deleteFailed: 'Label konnte nicht gelöscht werden',
      loadFailed: 'Typ-Labels konnten nicht geladen werden',
      duplicateName: 'Ein Label mit diesem Namen existiert bereits',
    },
    color: {
      label: 'Farbe:',
      byInstance: 'Instanz',
      byLabel: 'Label',
    },
  },
  sperm: {
    instancePanel: 'Spermien-Instanzen',
    instance: 'Spermium',
    newInstance: 'Neue Instanz',
    unassigned: 'Nicht zugewiesen',
    unclassified: 'Nicht klassifiziert',
    part: {
      head: 'Kopf',
      midpiece: 'Mittelstück',
      tail: 'Schwanz',
    },
    setAsHead: 'Als Kopf festlegen',
    setAsMidpiece: 'Als Mittelstück festlegen',
    setAsTail: 'Als Schwanz festlegen',
    assignTo: 'Zuweisen zu',
    export: {
      description:
        'Spermien-Morphologiemessungen (Kopf-, Mittelstück- und Schwanzlängen) nach Excel exportieren.',
      calibration: 'Kalibrierungsfaktor',
      instances: 'Instanzen',
      polylines: 'Polylinien',
      button: 'Spermien-Metriken exportieren',
      failed: 'Export der Spermien-Metriken fehlgeschlagen',
    },
  },
  feedback: {
    buttonTitle: 'Feedback senden',
    buttonLabel: 'Fehler oder Idee melden',
    buttonAriaLabel: 'Feedback-Formular öffnen',
    title: 'Feedback senden',
    subtitle:
      'Einen Fehler gefunden oder eine Idee? Schreiben Sie uns — wir lesen jeden Bericht.',
    typeBug: 'Fehlerbericht',
    typeFeature: 'Funktionsanfrage',
    titleLabel: 'Titel',
    titlePlaceholder: 'Kurze Zusammenfassung',
    bodyLabel: 'Details',
    bodyPlaceholder:
      'Schritte zur Reproduktion, was Sie erwartet haben, Screenshots wenn relevant...',
    submit: 'Senden',
    submittedSuccess: 'Danke! Ihr Feedback wurde gesendet.',
    submitFailed: 'Feedback konnte nicht gesendet werden',
    submittedNoEmail:
      'Danke! Ihr Feedback wurde gespeichert (E-Mail-Benachrichtigung steht aus).',
    attachmentStoreFailed:
      'Ihr Bericht wurde gesendet, aber die angehängte Datei konnte nicht gespeichert werden — bitte erneut anhängen.',
    attachmentPrompt:
      'Datei hierher ziehen oder klicken zum Auswählen — ein Screenshot oder das Video/ND2, um das es in Ihrem Bericht geht (bis zu 50 GB)',
    attachmentTooLarge: 'Datei zu groß — Limit ist 50 GB',
    attachmentInvalidType:
      'Nicht unterstützter Dateityp (nur Bild, Video oder ND2)',
    removeAttachment: 'Anhang entfernen',
    uploading: 'Hochladen…',
  },
  editor: {
    channelSwitcher: {
      title: 'Kanäle',
      detectionSource: 'Segmentierungsquelle',
    },
    kymograph: {
      title: 'Kymograph',
      sourceChannel: 'Quellkanal',
      computing: 'Kymograph wird berechnet…',
      downloadPng: 'PNG',
      showKymograph: 'Kymograph anzeigen',
      axisTime: 'Zeit (Frames)',
      axisAlong: 'Entlang Mikrotubulus (px) →',
      zoomIn: 'Vergrößern',
      zoomOut: 'Verkleinern',
      fit: 'Einpassen',
      empty: 'Kymograph konnte nicht berechnet werden.',
      velocityComputing: 'Geschwindigkeiten werden analysiert…',
      widthLabel: 'Intensitätsbreite',
      widthHint:
        'Breite (px) des um jede Trajektorie abgetasteten Bandes für Signal vs. Hintergrundintensität.',
      minIntensityLabel: 'Min. Intensität',
      minIntensityHint:
        'Trajektorien ausblenden, die schwächer sind als so viele rohe Intensitätseinheiten über ihrem eigenen lokalen Hintergrund. Absolut — unabhängig von der Anzeigeskalierung — aber nicht zwischen Kanälen vergleichbar. Leer oder 0 zeigt alle.',
      lineWidthLabel: 'Linienbreite',
      lineWidthHint:
        'Breite (px) der entlang des Mikrotubulus abgetasteten Linie, quer dazu gemessen. 1 tastet ein einzelnes Pixel ab.',
      lineReduceLabel: 'Über die Breite',
      lineReduceHint:
        'Wie die Pixel über die Linienbreite zu einem Wert werden. Mittelwert entspricht ImageJ; Maximum ist heller, wird aber von einzelnen heißen Pixeln verzerrt.',
      lineReduceMean: 'Mittelwert',
      lineReduceMax: 'Maximum',
      colVelocity: 'Nettogeschwindigkeit',
      colRunLength: 'Lauflänge (µm)',
      colRunTime: 'Laufzeit (s)',
      colIntensity: 'Intensität (Signal−Hintergrund)',
      colEdge: 'Rand',
      colBright: 'Helligkeit',
      brightHint:
        'Intensitäts-Ausreißer — wahrscheinlich ein Multi-Motor-Aggregat, kein einzelner Motor.',
      colSnr: 'SNR',
      edge: {
        left: 'Erreicht das linke Ende (läuft über den Mikrotubulus hinaus)',
        right: 'Erreicht das rechte Ende (läuft über den Mikrotubulus hinaus)',
        both: 'Erreicht beide Enden',
        none: 'Bleibt innerhalb des Mikrotubulus',
      },
      timeEdge: {
        first:
          'Erreicht das erste Bild (begann möglicherweise vor der Aufnahme)',
        last: 'Erreicht das letzte Bild (läuft möglicherweise nach der Aufnahme weiter)',
        both: 'Erreicht das erste und das letzte Bild',
        none: 'Beginnt und endet innerhalb der Aufnahme',
      },
      noBlobs: 'Keine bewegten Partikel erkannt',
      velocityFailed: 'Geschwindigkeitserkennung fehlgeschlagen.',
      filteredHidden:
        '{{count}} nicht-prozessive Trajektorie(n) unter 0.01 µm/s ausgeblendet.',
      dimHidden:
        '{{count}} Trajektorie(n) unter {{threshold}} Einheiten über dem Hintergrund ausgeblendet.',
      unmeasuredKept:
        '{{count}} Trajektorie(n) konnten nicht gemessen werden — die Intensitätsschwelle wurde auf sie nicht angewendet.',
      downloadTracks: 'Geschwindigkeits-CSV',
      uncalibrated:
        'Keine Pixelgröße-/Bildintervall-Kalibrierung — Geschwindigkeiten in px/Frame.',
    },
    channels: {
      toggleVisibility: 'Kanal-Sichtbarkeit umschalten',
      editColor: 'Farbe bearbeiten',
      opacity: 'Kanal-Deckkraft',
      renameHint: 'Doppelklick zum Umbenennen',
      renameFailed: 'Umbenennen fehlgeschlagen',
      renameTooLong: 'Name zu lang (max 128 Zeichen)',
      colorDialog: {
        title: 'Kanal-Farbe:',
        description:
          'Wählen Sie, wie dieser Kanal das zusammengesetzte Overlay einfärbt. Weiß lässt die zugrundeliegende Graustufe unverändert.',
        customLabel: 'Benutzerdefiniert',
      },
    },
    windowLevel: {
      title: 'Anzeige',
      channel: 'Kanal',
      min: 'Min',
      max: 'Max',
      brightness: 'Helligkeit',
      contrast: 'Kontrast',
      reset: 'Zurücksetzen',
      histogram: 'Histogramm',
      auto: 'Auto',
      autoHint:
        'Passt Min und Max an dieses Bild an, wie Auto in ImageJ. Erneutes Drücken sättigt stärker.',
      smooth: 'Bild glätten',
      smoothHint:
        'Mischt beim Vergrößern benachbarte Pixel. Ausgeschaltet erscheint jedes Bildpixel als scharfes Quadrat.',
    },
    frameNavigation: {
      frame: 'Bild',
      play: 'Abspielen',
      pause: 'Pause',
      buffering: 'Puffern…',
    },
  },

  folders: {
    folder: 'Ordner',
    home: 'Start',
    newFolder: 'Neuer Ordner',
    createFolder: 'Ordner erstellen',
    create: 'Erstellen',
    folderName: 'Ordnername',
    folderNamePlaceholder: 'z. B. Experiment A',
    rename: 'Umbenennen',
    renameFolder: 'Ordner umbenennen',
    deleteFolder: 'Ordner löschen',
    deleteFolderConfirm:
      'Ordner „{{name}}" löschen? {{projects}} Projekt(e) und {{subfolders}} Unterordner werden dauerhaft entfernt. {{shared}} geteilte Projekte kehren ins Stammverzeichnis zurück.',
    moveTo: 'Verschieben nach…',
    moveToRoot: 'Stamm (kein Ordner)',
    openFolder: 'Ordner {{name}} öffnen',
    empty: 'Leerer Ordner',
    created: 'Ordner erstellt',
    renamed: 'Ordner umbenannt',
    deleted: 'Ordner gelöscht',
    moved: 'Erfolgreich verschoben',
    moveSkipped: 'Verschieben übersprungen — kein Zugriff auf das Projekt',
    movePartial:
      '{{moved}} Projekt(e) verschoben; {{skipped}} übersprungen (kein Zugriff)',
    moveAllSkipped: '{{count}} Projekt(e) übersprungen — kein Zugriff',
    deletePartial:
      '{{deleted}} Projekt(e) gelöscht; {{failed}} fehlgeschlagen. Ordner behalten; bitte erneut versuchen.',
    duplicateName: 'Ein Ordner mit diesem Namen existiert hier bereits',
    cannotMoveIntoSelf:
      'Ein Ordner kann nicht in sich selbst oder einen eigenen Unterordner verschoben werden',
  },
  automatedEssays: {
    rerun: 'Erneut ausführen',
    rerunHint:
      'Führt diesen Ordner erneut mit den bereits auf dem Server gespeicherten Dateien aus — kein erneutes Hochladen nötig. Hochgeladene Dateien bleiben nach einem Lauf 30 Tage lang gespeichert, und so lange, wie ein aufgenommener Kanal oder ein Well nicht gemessen wurde oder ein Kanal keine Rolle hat.',
    rerunStarted: 'Der Lauf wurde erneut in die Warteschlange gestellt.',
    rerunFailed: 'Der Lauf konnte nicht erneut gestartet werden.',
    rerunNotMeasurable:
      'Dieser Ordner kann nicht gemessen werden, daher wurde nichts gestartet; seine Karte nennt den Grund.',
    rerunUnavailable:
      'Der Analysedienst konnte den Ordner gerade nicht lesen; es wurde nichts gestartet und der Lauf bleibt unverändert. Versuchen Sie es später erneut.',
    rerunInputGone:
      'Die hochgeladenen Dateien sind nicht mehr gespeichert, daher kann dieser Ordner nicht erneut ausgeführt werden. Laden Sie ihn erneut hoch, um ihn zu messen.',
    rerunConfirm:
      'Diesen Ordner erneut ausführen? Es werden die bereits auf dem Server gespeicherten Dateien verwendet.',
    rerunConfirmReplace:
      'Diesen Ordner erneut ausführen? Das aktuelle Ergebnis wird ersetzt — laden Sie es zuerst herunter, wenn Sie es behalten möchten.',
    navLabel: 'Automatisierte Assays',
    title: 'Automatisierte Assays',
    subtitle:
      'Laden Sie einen Ordner mit .nd2-Well-Aufnahmen hoch, um Länge und Intensität der Mikrotubuli für jedes Well zu messen.',
    dragFolder: 'Ziehen Sie einen Ordner mit .nd2-Wells hierher',
    dropHere: 'Ordner ablegen, um ihn hinzuzufügen',
    selectFolder: 'Ordner auswählen',
    onlyNd2: 'Es werden nur .nd2-Well-Aufnahmen verarbeitet.',
    filesSelected: '{{count}} .nd2-Datei(en) ausgewählt',
    clear: 'Leeren',
    uploadAndProcess: 'Hochladen & verarbeiten',
    flatField: 'Ungleichmäßige Ausleuchtung korrigieren (Flat Field)',
    flatFieldHint:
      'Misst aus den Lösungsaufnahmen des Kanals, wie hell jede Stelle des Bildfelds beleuchtet ist, und teilt die hintergrundbereinigten Intensitäten durch dieses Profil, sodass ein Mikrotubulus in einer Ecke denselben Wert ergibt wie in der Mitte. Rohe Intensitätsspalten bleiben unverändert; ein Kanal ohne Lösungsaufnahmen wird nicht korrigiert.',
    uploading: 'Hochladen… {{percent}} %',
    jobStarted: 'Upload abgeschlossen – Verarbeitung gestartet',
    uploadFailed: 'Upload fehlgeschlagen',
    downloadFailed: 'Download konnte nicht gestartet werden',
    yourRuns: 'Ihre Läufe',
    noRuns: 'Noch keine Läufe. Laden Sie einen Ordner hoch, um zu beginnen.',
    fileCount: '{{count}} Datei(en)',
    mtCount: '{{count}} Mikrotubuli',
    deviceDegraded: 'CPU (GPU nicht verfügbar)',
    deviceDegradedHint:
      'Dieser Lauf sollte die GPU verwenden, konnte sie aber nicht erreichen, lief daher auf der CPU und dauerte wesentlich länger. Bitte melden Sie dies.',
    deviceBusy: 'CPU (GPU belegt)',
    deviceBusyHint:
      'Die gemeinsam genutzte GPU war während der gesamten Wartezeit belegt, daher lief dieser Durchlauf auf der CPU und dauerte länger. Es liegt kein Fehler vor, eine Meldung ist nicht nötig.',
    download: 'Herunterladen',
    delete: 'Löschen',
    deleteConfirm:
      'Diesen Lauf und seine hochgeladenen Dateien löschen? Das lässt sich nicht rückgängig machen.',
    deleteConfirmKept:
      'Der Lauf hat einen aufgenommenen Kanal oder ein Well nicht gemessen, und diese Dateien sind die einzige Kopie davon.',
    deleteConfirmZip:
      'Das Ergebnis-ZIP wird ebenfalls gelöscht; laden Sie es vorher herunter, wenn Sie es behalten möchten.',
    deleteFailed: 'Der Lauf konnte nicht gelöscht werden',
    noNd2Found: 'In diesem Ordner wurden keine .nd2-Aufnahmen gefunden',
    someIgnored:
      'Verwende {{kept}} von {{total}} Dateien (nur .nd2 wird verarbeitet)',
    tooManyFiles:
      '{{count}} Dateien ausgewählt, aber höchstens {{max}} können auf einmal hochgeladen werden. Laden Sie den Ordner in Teilen hoch.',
    answerChannels: 'Beantworten',
    awaitingChannels:
      'Dieser Ordner braucht Antworten zu seinen Kanälen, bevor er gemessen werden kann. Bis Sie antworten, läuft nichts.',
    stoppedForChannels:
      'Dieser Lauf wurde angehalten, weil der Ordner Antworten zu seinen Kanälen braucht. Beantworten Sie die Fragen, um ihn zu starten; die hochgeladenen Dateien sind noch gespeichert.',
    channelsAsked:
      'Hochladen abgeschlossen — beantworten Sie die Fragen zu den Kanälen des Ordners, um den Lauf zu starten.',
    notMeasurable:
      'Hochladen abgeschlossen, aber dieser Ordner lässt sich nicht messen; seine Karte nennt den Grund.',
    channelsPending:
      'Hochladen abgeschlossen — der Server konnte die Kanäle des Ordners noch nicht lesen. Er versucht es weiter und startet den Lauf dann selbst oder fragt Sie auf der Karte des Auftrags.',
    awaitingChannelsPending:
      'Wartet, bis der Server die Kanäle des Ordners lesen kann. Der Lauf startet dann von selbst, oder Sie werden hier gefragt.',
    channelsChanged:
      'Die Fragen zu diesem Ordner haben sich seit seinem letzten Lauf geändert (die Analyse wurde aktualisiert). Beantworten Sie die neuen Fragen, um ihn erneut auszuführen; bis dahin läuft nichts.',
    rerunChannelsAsked:
      'Es wurde nichts gestartet: Der Ordner stellt jetzt Fragen zu seinen Kanälen. Beantworten Sie sie, um ihn erneut auszuführen.',
    notice: {
      unmeasured:
        '{{channel}} wurde aufgenommen, aber nicht gemessen. Die Rohdaten bleiben erhalten, bis Sie den Lauf löschen.',
      noSolution:
        'Kein Lösungskanal für {{channel}}: Die Lösungsspalte ist leer, daher können seine Intensitäten nicht auf ungleichmäßige Ausleuchtung korrigiert werden.',
      focusUncalibrated:
        '{{channel}}: Die Fokusprüfung ist für diesen Kanal nicht kalibriert, nur Werte.',
      saturated:
        '{{channel}}: {{p}} % der Pixel unter Mikrotubuli sind gesättigt.',
      noMicrotubules: 'Wells ohne Mikrotubuli ({{count}}): {{wells}}.',
      layoutRefused:
        'Kanäle ohne Rolle ({{count}}): {{channels}}. Sie brauchen eine, bevor dieser Ordner gemessen werden kann. Es wurde nichts gemessen; die Rohdaten bleiben erhalten.',
      mainChannel:
        'results.csv enthält {{channel}} ({{rule}}). Jeder weitere gemessene Kanal hat eine eigene Tabelle.',
      wellsNotMeasured:
        'Nicht gemessen, {{reason}}: {{wells}}. Die Rohdaten bleiben erhalten, bis Sie den Lauf löschen.',
      flatField:
        '{{channel}}: Intensitäten auf ungleichmäßige Ausleuchtung korrigiert anhand von {{solution}} (Aufnahmen: {{count}}, Ecken bei {{corner}} % der Mitte, Profil {{profile}}).',
      flatNotApplied:
        '{{channel}}: Intensitäten nicht auf ungleichmäßige Ausleuchtung korrigiert, {{reason}}.',
      wellsSkipped:
        'Wells, die nach Ihrer Antwort ausgelassen wurden ({{count}}): {{wells}}.',
      answerNoLongerApplies:
        'Eine frühere Antwort wurde nicht verwendet, weil der Ordner sie nicht mehr erfragt: {{reason}}.',
    },
    noticeRule: {
      lowestWavelength: 'niedrigste Wellenlänge, ohne Nachfrage gewählt',
      answer: 'Ihre Wahl',
      memory: 'aus einem früheren Ordner übernommen',
      onlyMeasurable:
        'der einzige gemessene Kanal, den die gemessenen Wells haben',
    },
    wellReason: {
      recordedTwice:
        'zweimal aufgenommen, und niemand hat gewählt, welche Aufnahme zählt',
      missingPart: 'ohne {{channels}}, das die anderen Wells haben',
      filesDoNotFit:
        'die Dateien lassen sich nicht zu einer Aufnahme zusammensetzen oder zeigen andere Positionen oder eine andere Bildgröße',
      untimed:
        'mehrfach aufgenommen, und die Dateien lassen sich nicht nach Aufnahmezeit zuordnen (keine verwendbare Zeit in {{files}})',
      framesDiffer: 'die gemessenen Kanäle haben unterschiedlich viele Bilder',
      unreadable:
        'eine Datei ließ sich nicht lesen, oder die Dateien zeigen nicht dieselben Stellen',
      segmentationFailed:
        'die Segmentierung ist an jeder Position fehlgeschlagen',
      other: 'aus einem anderen Grund',
    },
    flatReason: {
      noSolution: 'es gibt keinen Lösungskanal',
      weakSolution:
        'die Lösungsaufnahmen sind für ein verlässliches Profil zu dunkel: ein kleiner Fehler im Kamera-Offset würde es verzerren',
      badFit:
        'die Lösungsaufnahmen ergeben kein brauchbares Ausleuchtungsprofil',
      notSmooth:
        'die Lösungsaufnahmen sind nicht glatt (eine Blase, ein Rand oder Schmutz)',
      saturated: 'die Lösungsaufnahmen sind gesättigt (überbelichtet)',
      offsetMismatch:
        'die Lösungsaufnahmen wurden mit einer anderen Kameraeinstellung aufgenommen',
      otherLine:
        'der dafür gewählte Lösungskanal nennt nicht dieselbe Laserlinie',
      other: 'die Lösungsaufnahmen waren nicht verwendbar',
    },
    answerReason: {
      roleByRule:
        'die Rolle von {{target}}, Antwort „{{answer}}“; die Regeln legen sie jetzt fest',
      oneMainChannel:
        'der Hauptkanal, Antwort „{{answer}}“; {{main}} ist jetzt der einzige gemessene Kanal, den die gemessenen Wells haben',
      partnerByRule:
        'der Lösungskanal zu {{target}}, Antwort „{{answer}}“; die Regeln ordnen ihm jetzt {{solution}} zu',
      noPartner:
        'der Lösungskanal zu {{target}}, Antwort „{{answer}}“; nach den Regeln hat er jetzt keinen',
      notMeasured:
        'der Lösungskanal zu {{target}}, Antwort „{{answer}}“; {{target}} wird nicht mehr gemessen',
      wellComplete:
        'Well {{target}}, Antwort „{{answer}}“; ihm fehlt kein Kanal mehr, den der Lauf liest, daher wird es nicht ausgelassen',
      wellRefused:
        'Well {{target}}, Antwort „{{answer}}“; das Well kann nicht gemessen werden (siehe die Zeile zu nicht gemessenen Wells)',
      notAsked: '{{question}} {{target}}, Antwort „{{answer}}“',
    },
    channels: {
      title: 'Kanäle von {{name}}',
      titleUnnamed: 'Kanäle des hochgeladenen Ordners',
      intro:
        'Beantworten Sie diese Fragen zu den Kanälen des Ordners. Der Lauf startet, sobald nichts mehr offen ist; bis dahin wird nichts gemessen.',
      nextRound:
        'Ihre Antworten haben die vorigen Fragen geklärt; diese folgen daraus.',
      loading: 'Ordner wird gelesen…',
      colChannel: 'Kanal',
      colRole: 'Rolle',
      roleOpen: 'noch offen',
      role: {
        trace: 'Verfolgung (darauf werden die Mikrotubuli gefunden)',
        measure: 'Messung (Intensität unter den Mikrotubuli)',
        solution: 'Lösung (Signal in der Lösung)',
        skip: 'auslassen (nicht verwendet)',
      },
      by: {
        rule: 'aus dem Namen',
        user: 'Ihre Antwort',
        memory: 'gemerkt',
        default: 'Standard',
      },
      reason: {
        unknown: 'der Name sagt nicht, was er ist',
        two_roles: 'der Name nennt mehr als eine Rolle',
        conflict_config: 'Name und optische Konfiguration widersprechen sich',
        conflict_light: 'Name und Lichtweg widersprechen sich',
        conflict_wavelength: 'Name und Anregungswellenlänge widersprechen sich',
        two_trace: 'mehr als ein Kanal sieht wie der Verfolgungskanal aus',
        no_trace: 'kein Kanal wurde als Verfolgungskanal erkannt',
        twice_in_file:
          'er ist in einer Datei zweimal aufgenommen und kann nur ausgelassen werden',
        only_refused_wells:
          'nur Wells, deren Dateien nicht lesbar sind oder keine gemeinsame Aufnahme ergeben, enthalten ihn; kein gemessenes Well hat ihn, er kann nur ausgelassen werden',
        other: 'seine Rolle ist nicht klar',
      },
      q1: 'Was ist {{name}}?',
      q2: 'Welcher Kanal kommt in results.csv? Jeder weitere gemessene Kanal bekommt eine eigene Tabelle.',
      q3: 'Welcher Lösungskanal gehört zu {{channel}}?',
      q3None: 'keiner (die Lösungsspalte bleibt leer)',
      q5: 'Well {{well}} wurde mehrmals aufgenommen. Welche Aufnahme zählt?',
      q5Recording: 'Aufnahme {{n}}',
      q5Both: 'beide',
      q5Detail: '{{time}} · Positionen: {{positions}} · {{files}}',
      timeUnknown: 'Zeit nicht aufgezeichnet',
      q6: 'Well {{well}} fehlt {{channels}}.',
      q6Measure: 'messen, was vorhanden ist',
      q6Skip: 'das Well nicht messen',
      q6TraceMissing:
        'Ohne einen Kanal, auf dem die Mikrotubuli gefunden werden, kann das Well nur ungemessen bleiben.',
      q6MainMissing:
        'Ohne {{channel}}, den Hauptkanal (den in results.csv), kann das Well nur ungemessen bleiben.',
      allWells: 'Alle {{count}} Wells:',
      suggested: {
        lowestWavelength: 'Vorschlag: niedrigste Wellenlänge',
        noSolution: 'Vorschlag: kein Lösungskanal',
        other: 'Vorschlag',
      },
      submit: 'Antworten senden',
      later: 'Später beantworten',
      started: 'Antworten gespeichert — der Lauf wurde gestartet.',
      invalid: 'Diese Antworten passen nicht zu diesem Ordner:',
      failed:
        'Die Antworten konnten nicht gespeichert werden. Versuchen Sie es erneut.',
      unavailable:
        'Der Ordner kann gerade nicht gelesen werden. Versuchen Sie es später; der Auftrag wartet weiter.',
      inputGone:
        'Die hochgeladenen Dateien sind nicht mehr gespeichert, daher lassen sich die Fragen nicht beantworten.',
      changed:
        'Dieser Auftrag hat sich inzwischen geändert. Schließen Sie dieses Fenster und öffnen Sie es erneut.',
      questionsChanged:
        'Die Fragen zu diesem Ordner haben sich geändert, seit sie gestellt wurden (die Analyse wurde aktualisiert). Bitte beantworten Sie die neuen:',
      nothingToAsk:
        'Der Lauf hat wegen Fragen zu den Kanälen angehalten, aber der erneut gelesene Ordner stellt keine. Führen Sie ihn erneut aus: Der Lauf liest den Ordner neu.',
      answersIgnored:
        'Der Analysedienst hat den Lauf ohne Ihre Antworten übernommen (er ist älter als die Kanalfragen), daher ist der Auftrag als fehlgeschlagen markiert. Führen Sie ihn erneut aus, sobald der Dienst aktualisiert ist.',
      startedNoQuestions:
        'Der Server hat die Kanäle des Ordners gelesen: Es gibt nichts zu beantworten, und der Lauf hat begonnen.',
    },
    error: {
      emptyOutput:
        'Der Lauf endete, ohne dass in results.csv etwas gemessen wurde, daher wurde nichts verpackt. Führen Sie ihn erneut aus — die hochgeladenen Dateien sind noch gespeichert.',
      channelsExpired:
        'Die Fragen zu den Kanälen dieses Ordners wurden nicht beantwortet, bevor seine hochgeladenen Dateien abliefen; sie wurden gelöscht. Laden Sie den Ordner erneut hoch, um ihn zu messen.',
      channelsUnread:
        'Der Server konnte die Kanäle dieses Ordners 6 Stunden lang nicht lesen, daher wurde nichts ausgeführt. Versuchen Sie es mit „Erneut ausführen“ noch einmal; die hochgeladenen Dateien sind noch gespeichert.',
      answersIgnored:
        'Der Analysedienst hat diesen Lauf ohne Ihre Antworten zu den Kanälen übernommen (er ist älter als die Fragen), daher wird sein Ergebnis nicht verwendet. Führen Sie ihn erneut aus, sobald der Dienst aktualisiert ist.',
    },
    status: {
      queued: 'In Warteschlange',
      running: 'Verarbeitung',
      completed: 'Abgeschlossen',
      failed: 'Fehlgeschlagen',
      awaiting_channels: 'Wartet auf Antworten',
      readingChannels: 'Liest Kanäle',
    },
  },
  kymographEditor: {
    openFromVideoEditor: 'Kymographen',
    viewer: {
      panHint:
        'Scrollen zum Zoomen · leere Fläche ziehen (Werkzeug Auswählen) oder mit der mittleren Maustaste ziehen zum Verschieben',
    },
    source: {
      auto: 'Automatisch',
      edited: 'Bearbeitet',
      manual: 'Manuell',
    },
    overlay: {
      trajectoryTitle: 'Trajektorie {{n}} ({{source}})',
      changedFrame: 'Der Mikrotubulus hat sich in diesem Frame verändert',
      extendFromEnd:
        'Klicken, um die Trajektorie von diesem Ende aus zu verlängern',
    },
    metrics: {
      title: 'Messwerte',
      colSource: 'Quelle',
      pending: 'Wird aktualisiert…',
      unmeasured:
        'Nicht gemessen: weniger als 2 Punkte liegen auf aktuellen Frames.',
      empty: 'Keine Trajektorien auf diesem Kymograph.',
    },
    trackList: {
      empty:
        'Dieses Video hat keine verfolgten Mikrotubuli. Mit „Kymograph anzeigen“ auf einer Polylinie im Video-Editor sehen Sie eine nicht verfolgte.',
      edited: 'Bearbeitet',
      needsReview: 'Zu prüfen',
      frames: 'Frames {{first}}–{{last}}',
      untracked: 'Nicht verfolgte Polylinie · Frame {{frame}}',
      untrackedNoFrame: 'Nicht verfolgte Polylinie',
      orphansTitle: 'Verwaiste Bearbeitungen',
      orphansHint:
        'Diese gespeicherten Trajektorien haben ihren Mikrotubulus verloren, als das Video neu verfolgt wurde. Hängen Sie sie an den geöffneten Mikrotubulus an oder löschen Sie sie. Sie werden nicht exportiert.',
      orphanSummary:
        '{{channel}} · Trajektorien: {{count}} · ab Frame {{frame}}',
      orphanSummaryFrameDeleted:
        '{{channel}} · Trajektorien: {{count}} · ab einem gelöschten Frame',
      attachHere: 'An {{label}} anhängen',
      attachBlocked:
        '{{label}} hat auf {{channel}} bereits gespeicherte Trajektorien',
      attachDirty:
        'Speichern Sie Ihre Änderungen zuerst oder machen Sie sie rückgängig',
      attachPending:
        'Das Video wird noch segmentiert oder verfolgt. Diese Trajektorien können von selbst zu ihrem Mikrotubulus zurückkehren. Anhängen lassen sie sich, sobald das abgeschlossen ist; laden Sie diese Seite dann neu.',
      delete: 'Löschen',
      confirmDeleteTitle: 'Diese verwaisten Trajektorien löschen?',
      confirmDeleteBody:
        'Sie werden für alle in diesem Projekt entfernt. Dies kann nicht rückgängig gemacht werden.',
    },
    unsaved: {
      title: 'Änderungen an den Trajektorien speichern?',
      description:
        'Die Trajektorien auf diesem Kymograph haben ungespeicherte Änderungen. Wenn Sie ohne Speichern fortfahren, gehen sie verloren.',
      saveAndContinue: 'Speichern und fortfahren',
      discard: 'Änderungen verwerfen',
    },
    conflict: {
      title: 'Jemand anderes hat diese Trajektorien geändert',
      body: 'Ein anderer Benutzer hat diesen Kymograph gespeichert, nachdem Sie ihn geöffnet haben. Laden Sie neu, um seine Version zu sehen; Ihre ungespeicherten Änderungen hier werden verworfen.',
      geometryTitle: 'Der Mikrotubulus hat sich im Video geändert',
      geometryBody:
        'Der Mikrotubulus hat sich im Video geändert, nachdem dieser Kymograph geladen wurde. Laden Sie neu, um den aktuellen Kymograph zu sehen; Ihre ungespeicherten Änderungen hier werden verworfen.',
      keepEditing: 'Weiter bearbeiten',
      reload: 'Neu laden',
      leftBehind:
        'Die letzte Änderung an Trajektorien, die Sie vor dem Verlassen dieses Kymographen vorgenommen haben, konnte nicht gespeichert werden.',
      existsTitle: 'Dieser Mikrotubulus hat bereits gespeicherte Trajektorien',
      existsBody:
        'Hängen Sie die verwaisten Trajektorien an einen Mikrotubulus an, der auf diesem Kanal keine hat, oder löschen Sie zuerst einen der Sätze.',
      orphanTitle: 'Diese verwaisten Trajektorien haben sich geändert',
      orphanBody:
        'Jemand hat sie geändert oder gelöscht, nachdem diese Seite sie aufgelistet hat, oder sie sind zu ihrem Mikrotubulus zurückgekehrt. Laden Sie die Liste neu, um sie im aktuellen Zustand zu sehen; der hier geöffnete Kymograph behält seine Änderungen.',
      orphanHoldsTrack:
        'Frühere Bearbeitungen dieses Mikrotubulus in diesem Kanal stehen unter Verwaiste Bearbeitungen. Hängen Sie sie hier an (machen Sie Ihre Änderungen zuerst rückgängig) oder löschen Sie sie, und versuchen Sie es dann erneut. Ihre ungespeicherten Änderungen bleiben erhalten.',
      orphanedMeanwhile:
        'Nicht übernommen: Kein Mikrotubulus im Video passt mehr zu diesen Trajektorien, daher stehen sie jetzt unter Verwaiste Bearbeitungen. Hängen Sie sie dort an einen Mikrotubulus an, oder löschen Sie sie.',
    },
    shortcuts: {
      categories: {
        tools: 'Werkzeuge',
        edit: 'Bearbeiten',
        view: 'Ansicht',
        navigation: 'Navigation',
      },
      select: 'Trajektorien und Stützpunkte auswählen',
      draw: 'Trajektorie zeichnen: Klicken fügt Punkte hinzu, Doppelklick oder Eingabe beendet sie. Beginnen Sie an einem Ende der ausgewählten Trajektorie, um sie zu verlängern',
      split:
        'Teilen: Trajektorie anklicken, dann zwei Punkte einer Linie quer darüber',
      merge:
        'Verbinden: einen Punkt auf einer Trajektorie anklicken, dann auf einer anderen',
      deleteTrajectory: 'Ausgewählte Trajektorie löschen',
      deleteVertex: 'Stützpunkt löschen',
      insertVertex: 'Stützpunkt in die ausgewählte Trajektorie einfügen',
      undo: 'Rückgängig',
      redo: 'Wiederholen',
      save: 'Speichern',
      prevTrack: 'Vorheriger Mikrotubulus',
      nextTrack: 'Nächster Mikrotubulus',
      finishDraft: 'Gezeichnete Trajektorie oder Verlängerung abschließen',
      cancel: 'Zeichnen, Verbinden oder Schneiden abbrechen',
      rightClickVertex: 'Rechtsklick auf einen Stützpunkt',
      shiftClickSegment: 'Umschalt+Klick auf ein Segment',
      deleteTool:
        'Löschwerkzeug: eine Trajektorie anklicken, um sie zu löschen',
      cycleTools: 'Nächstes Werkzeug',
      cycleToolsBack: 'Vorheriges Werkzeug',
      zoomIn: 'Vergrößern',
      zoomOut: 'Verkleinern',
      fit: 'Einpassen',
      toggleTrajectories: 'Trajektorien ein- oder ausblenden',
      help: 'Tastenkürzel anzeigen',
      footerNote:
        'Diese Tastenkürzel gelten im Kymograph-Editor, solange Sie nicht in ein Feld tippen oder aus einer geöffneten Liste wählen.',
    },
    rail: {
      select: 'Auswählen',
      draw: 'Trajektorie zeichnen',
      split: 'Teilen',
      merge: 'Verbinden',
      delete: 'Trajektorie löschen',
    },
    sidebar: {
      trajectories: 'Trajektorien',
    },
    trajectories: {
      hide: 'Trajektorien ausblenden',
      show: 'Trajektorien einblenden',
      hiddenNote:
        'Die Trajektorien sind ausgeblendet. Mit {{key}} oder dem Auge blenden Sie sie wieder ein; die Wahl eines Werkzeugs blendet sie ebenfalls ein. Bis dahin warten Entf, Rückgängig und Wiederholen.',
      historyHidden:
        'Blenden Sie die Trajektorien ein, um rückgängig zu machen oder zu wiederholen',
    },
    display: {
      autoHint:
        'Passt Min und Max an diesen Kymographen an, wie Auto in ImageJ. Erneutes Drücken sättigt stärker.',
      windowUnavailable:
        'Min und Max brauchen die Rohintensitäten des Kymographen, die dieser Server noch nicht sendet. Helligkeit und Kontrast wirken weiterhin.',
      windowFailed:
        'Die Rohintensitäten dieses Kymographen konnten nicht gelesen werden, daher sind Min und Max nicht verfügbar. Helligkeit und Kontrast wirken weiterhin.',
    },
    modeInstructions: {
      select: {
        select:
          'Klicken Sie eine Trajektorie an, um sie auszuwählen; ziehen Sie ihre Punkte, um sie zu verschieben',
        vertices:
          'Umschalt+Klick auf die ausgewählte Trajektorie fügt einen Punkt hinzu; Rechtsklick auf einen Punkt löscht ihn',
      },
      draw: {
        start: 'Klicken Sie, um den ersten Punkt zu setzen',
        extend:
          'Oder klicken Sie auf ein Ende der ausgewählten Trajektorie, um sie von dort zu verlängern',
        next: 'Klicken Sie, um Punkte hinzuzufügen',
        finish: 'Doppelklick oder Enter beendet; Esc bricht ab',
      },
      split: {
        select: '1. Klicken Sie eine Trajektorie an, um sie auszuwählen',
        first: '2. Klicken Sie, wo die Schnittlinie beginnt',
        second:
          '3. Klicken Sie, wo sie endet: Die Trajektorie wird geteilt, wo die Linie sie kreuzt',
        cancel: 'Esc geht einen Schritt zurück',
      },
      merge: {
        first: '1. Klicken Sie auf einen Punkt einer Trajektorie',
        second:
          '2. Klicken Sie auf einen Punkt der anderen: Die frühere bleibt bis zu ihrem Punkt, die spätere ab ihrem Punkt',
        cancel: 'Esc bricht ab',
      },
      delete: {
        click: 'Klicken Sie eine Trajektorie an, um sie zu löschen',
        undo: 'Strg+Z holt sie zurück',
      },
    },
    statusBar: {
      trajectories: 'Trajektorien:',
      points: 'Punkte:',
      selected: 'Ausgewählt:',
      hidden: 'Trajektorien ausgeblendet',
    },
    header: {
      backToProject: 'Zurück zum Projekt',
      videoEditor: 'Video-Editor',
      previousTrack: 'Vorheriger Mikrotubulus',
      nextTrack: 'Nächster Mikrotubulus',
      previous: 'Vorheriger',
      next: 'Nächster',
      position: 'Mikrotubulus {{current}} von {{total}}',
      goToTrack: 'Zu Mikrotubulus springen (1–{{total}})',
      saved: 'Gespeichert',
      unsaved: 'Ungespeicherte Änderungen',
      saving: 'Wird gespeichert…',
      readOnly: 'Nur lesen: nicht verfolgte Polylinie',
      save: 'Speichern',
      undo: 'Rückgängig',
      redo: 'Wiederholen',
      revert: 'Auf automatisch zurücksetzen',
      revertTitle: 'Auf automatische Erkennung zurücksetzen?',
      revertBody:
        'Damit werden die gespeicherten Trajektorien dieses Mikrotubulus auf diesem Kanal für alle im Projekt gelöscht und ungespeicherte Änderungen hier verworfen. Der Kymograph kehrt zur automatischen Erkennung zurück.',
      redetect: 'Neu erkennen',
      redetectTitle:
        'Trajektorien durch eine neue automatische Erkennung ersetzen?',
      redetectBody:
        'Jede Trajektorie auf diesem Kymograph wird ersetzt. Mit Strg+Z können Sie das rückgängig machen.',
      redetecting: 'Erkennung läuft…',
      detection: 'Erkennung',
      minIntensityRedetect: 'Wirkt beim „Neu erkennen“.',
      tools: 'Trajektorien-Werkzeuge',
      downloadMatrix: 'Intensitäts-CSV',
      downloadTracksMeasuring:
        'Verfügbar, sobald die Trajektorien neu gemessen sind',
    },
    page: {
      loading: 'Mikrotubuli werden geladen…',
      loadFailed: 'Die Mikrotubuli dieses Videos konnten nicht geladen werden.',
      channelCoverage:
        'Dieser Kanal hat auf einigen Einzelbildern des Videos kein Bild, daher gibt es für ihn keinen Kymographen.',
      trackGone:
        'Dieser Mikrotubulus ist nicht mehr im Video (es wurde neu verfolgt).',
      saved: 'Trajektorien gespeichert',
      saveFailed: 'Speichern fehlgeschlagen. Ihre Änderungen sind noch da.',
      transientBanner:
        'Diese Polylinie wird nicht über Frames hinweg verfolgt. Sie können ihren Kymograph ansehen, ihre Trajektorien aber nicht speichern.',
      pointsDropped:
        'Punkte auf gelöschten Frames wurden aus den Trajektorien entfernt (Anzahl Frames: {{count}}).',
    },
    review: {
      banner:
        'Seit dem Speichern dieser Trajektorien geänderte Frames: {{count}}. Prüfen Sie sie und klicken Sie dann auf Übernehmen. Speichern markiert sie ebenfalls als geprüft.',
      accept: 'Übernehmen',
      acceptDisabled:
        'Speichern Sie Ihre Änderungen zuerst oder machen Sie sie rückgängig',
      acceptWaitsForImage:
        'Warten Sie, bis das Kymographenbild aktualisiert ist',
      accepted: 'Als geprüft markiert',
    },
    refusal: {
      min_vertices: 'Eine Trajektorie braucht mindestens 2 Punkte.',
      not_increasing: 'Jeder Punkt muss zeitlich nach dem vorherigen liegen.',
      not_earlier:
        'Beim Verlängern des Anfangs einer Trajektorie muss jeder Punkt zeitlich vor dem vorherigen liegen.',
      duplicate_row: 'Auf diesem Frame gibt es bereits einen Punkt.',
      outside_span:
        'Klicken Sie mit gedrückter Umschalttaste zwischen zwei Punkte der ausgewählten Trajektorie.',
      too_many_points:
        'Diese Trajektorie hat bereits die Höchstzahl an Punkten ({{max}}).',
      too_many_trajectories:
        'Dieser Kymograph hat bereits die Höchstzahl an Trajektorien ({{max}}).',
      same_time_index:
        'Zwei Punkte auf demselben Frame lassen sich nicht verbinden.',
      endpoint: 'Eine Trajektorie lässt sich nicht an ihrem Ende teilen.',
      no_crossing:
        'Die Linie kreuzt die ausgewählte Trajektorie nicht. Klicken Sie zwei Punkte auf beiden Seiten von ihr.',
      not_found: 'Diese Trajektorie existiert nicht mehr.',
      piece_dropped: 'Ein Stück mit weniger als 2 Punkten wurde entfernt.',
    },
  },
  segmenter: {
    dashboard: {
      title: 'Segmentierer',
      subtitle: 'Few-Shot-Datensätze zur Polygon-Annotation mit Selbsttraining',
      newDataset: 'Neuer Datensatz',
      noDatasets: 'Noch keine Datensätze.',
      createFirst: 'Ersten Datensatz erstellen',
      deleteDataset: 'Datensatz löschen',
      imageCount: '{{count}} Bild(er)',
      createDialogTitle: 'Neuer Datensatz',
      createDialogDescription:
        'Datensätze gruppieren unbeschriftete Bilder, die Sie mit eigenen Klassen annotieren.',
      nameLabel: 'Name des Datensatzes',
      namePlaceholder: 'z. B. Zellkerne — Runde 1',
      creating: 'Wird erstellt…',
      create: 'Erstellen',
      deleteConfirmTitle: 'Datensatz löschen?',
      deleteConfirmDescription:
        'Dies löscht „{{name}}“ sowie alle zugehörigen Bilder, Klassen und Annotationen dauerhaft. Dies kann nicht rückgängig gemacht werden.',
      cancel: 'Abbrechen',
      deleting: 'Wird gelöscht…',
      delete: 'Löschen',
      loadFailed: 'Datensätze konnten nicht geladen werden',
      created: 'Datensatz erstellt',
      createFailed: 'Datensatz konnte nicht erstellt werden',
      deleted: 'Datensatz gelöscht',
      deleteFailed: 'Datensatz konnte nicht gelöscht werden',
    },
    datasetDetail: {
      backLabel: 'Zurück zu den Datensätzen',
      loading: 'Wird geladen…',
      imageCount: '{{count}} Bild(er)',
      noImages:
        'Noch keine Bilder. Ziehen Sie welche oben hinein, um zu beginnen.',
      annotated: 'Annotiert',
      deleteImage: 'Bild löschen',
      deleteConfirmTitle: 'Bild löschen?',
      deleteConfirmDescription:
        'Dies löscht „{{name}}“ und seine Annotation dauerhaft. Dies kann nicht rückgängig gemacht werden.',
      cancel: 'Abbrechen',
      deleting: 'Wird gelöscht…',
      delete: 'Löschen',
      loadFailed: 'Datensatz konnte nicht geladen werden',
      deleteFailed: 'Bild konnte nicht gelöscht werden',
    },
    upload: {
      skippedVideo:
        '{{count}} Datei(en) übersprungen — der Segmentierer akzeptiert nur statische Bilder',
      success: '{{count}} Bild(er) hochgeladen',
      partialFail:
        '{{uploaded}} hochgeladen, {{failed}} fehlgeschlagen — Format/Größe prüfen',
      failed: 'Upload fehlgeschlagen',
    },
    classes: {
      panelTitle: 'Klassen',
      newClass: 'Neue Klasse',
      loading: 'Klassen werden geladen…',
      empty:
        'Noch keine Klassen. Erstellen Sie eine, um mit dem Annotieren zu beginnen.',
      renameLabel: 'Klasse umbenennen',
      deleteLabel: 'Klasse löschen',
      unclassified: 'Nicht klassifiziert',
      unknown: 'Unbekannte Klasse',
      activeClass: 'Aktive Klasse',
      pickerEmpty: 'Noch keine Klassen — erstellen Sie vor dem Zeichnen eine.',
      dialogTitleCreate: 'Neue Klasse',
      dialogTitleRename: 'Klasse umbenennen',
      dialogDescription:
        'Geben Sie der Klasse einen Namen und eine Farbe, mit der ihre Polygone gezeichnet werden.',
      nameLabel: 'Klassenname',
      namePlaceholder: 'z. B. Zellkern',
      colorLabel: 'Farbe',
      cancel: 'Abbrechen',
      create: 'Erstellen',
      save: 'Speichern',
      loadFailed: 'Klassen konnten nicht geladen werden',
      createFailed: 'Klasse konnte nicht erstellt werden',
      nameClash: 'Eine Klasse mit diesem Namen existiert bereits',
      renameFailed: 'Klasse konnte nicht umbenannt werden',
      deleteFailed: 'Klasse konnte nicht gelöscht werden',
    },
    editor: {
      missingRouteParams: 'In der Route fehlt die Datensatz- oder Bild-ID.',
      back: 'Zurück',
      selectMode: 'Auswählen',
      drawPolygon: 'Polygon zeichnen',
      editVertices: 'Eckpunkte bearbeiten',
      deletePolygon: 'Polygon löschen',
      undo: 'Rückgängig',
      redo: 'Wiederholen',
      zoomOut: 'Verkleinern',
      zoomIn: 'Vergrößern',
      resetView: 'Ansicht zurücksetzen',
      save: 'Speichern',
      saveUnsaved: 'Speichern*',
      saved: 'Annotation gespeichert',
      saveFailed: 'Annotation konnte nicht gespeichert werden',
      loadFailed: 'Annotation konnte nicht geladen werden',
      saveDisabledLoadError:
        'Das Speichern ist deaktiviert, bis die Annotation dieses Bildes erfolgreich geladen wurde — so wird verhindert, dass Ihre gespeicherte Arbeit durch eine leere Annotation überschrieben wird.',
      retry: 'Erneut versuchen',
      imageLoadFailed: 'Bild konnte nicht geladen werden',
      imageAlt: 'Zu annotierendes Bild',
      minVertices: 'Ein Polygon benötigt mindestens 3 Punkte',
    },
    polygonList: {
      title: 'Polygone ({{count}})',
      empty:
        'Noch keine Polygone. Wechseln Sie zu „Polygon zeichnen“ und klicken Sie auf das Bild.',
      instance: 'Instanz {{id}}',
      points: '{{count}} Punkte',
      changeClass: 'Klasse ändern',
      delete: 'Polygon löschen',
    },
  },
  kymographProject: {
    view: { label: 'Anzeigen', frames: 'Frames', kymographs: 'Kymographen' },
    channel: 'Kanal',
    loading: 'Kymographen werden geladen…',
    section: {
      frames: 'Frames: {{count}}',
      microtubules: 'Mikrotubuli: {{count}}',
      microtubulesUnknown: 'Mikrotubuli: –',
      edited: 'Bearbeitet: {{count}}',
      needsReview: 'Zu prüfen: {{count}}',
      channelMissing:
        'Dieses Video hat keinen Kanal {{channel}}; angezeigt wird {{fallback}}.',
      empty: 'Dieses Video hat keine verfolgten Mikrotubuli.',
      loadFailed: 'Die Mikrotubuli dieses Videos konnten nicht geladen werden.',
      retry: 'Erneut versuchen',
      showMore: 'Mehr anzeigen ({{count}})',
    },
    card: {
      open: '{{label}} im Kymograph-Editor öffnen',
      pending: 'Wird erstellt…',
      unavailable: 'Keine Vorschau',
      edited: 'Bearbeitet',
      needsReview: 'Zu prüfen',
    },
  },
  videoTracking: {
    panelTitle: 'Bildübergreifendes Tracking',
    state: {
      pending: 'Wartet',
      running: 'Läuft',
      failed: 'Fehlgeschlagen',
    },
    exportsWait:
      'Ein Export dieser Videos wartet, bis ihr Tracking abgeschlossen ist, damit er Track-IDs (und die Wachstumsraten der Mikrotubuli) enthält.',
    failedHint:
      'Ein Video, dessen Tracking fehlgeschlagen ist, hat keine Track-IDs (und keine Wachstumsraten der Mikrotubuli). Wird eines seiner Einzelbilder erneut segmentiert, läuft das Tracking erneut.',
    doneToast: 'Tracking von {{name}} abgeschlossen',
    failedToast:
      'Tracking von {{name}} fehlgeschlagen: Das Video hat keine Track-IDs',
    exportWaitStatus: 'Warten auf den Abschluss des Trackings von {{videos}}…',
    exportNoticeRunning:
      'Das Tracking von {{videos}} ist noch nicht abgeschlossen. Der Export wartet darauf, damit er Track-IDs (und die Wachstumsraten der Mikrotubuli) enthält.',
    exportNoticeFailed:
      'Das Tracking von {{videos}} ist fehlgeschlagen: Diese Videos werden ohne Track-IDs (und ohne Wachstumsraten der Mikrotubuli) exportiert.',
    exportFailedToast:
      'Ohne Track-IDs exportiert, weil ihr Tracking fehlgeschlagen ist: {{videos}}',
  },
  admin: {
    navLabel: 'Administration',
    usersTitle: 'Registrierte Benutzer',
    usersDescription:
      'Wählen Sie einen Benutzer aus, um sich zur Fehlersuche und Unterstützung als dieser anzumelden. Jede Sitzung wird im Audit-Log festgehalten.',
    searchPlaceholder: 'Nach E-Mail oder Benutzername suchen',
    columnUsername: 'Benutzername',
    columnProjects: 'Projekte',
    columnRegistered: 'Registriert',
    badgeAdmin: 'Administrator',
    logInAs: 'Anmelden als',
    cannotImpersonateSelf: 'Das ist Ihr eigenes Konto.',
    cannotImpersonateAdmin:
      'Administratorkonten können nicht übernommen werden.',
    impersonateFailed: 'Anmeldung als dieser Benutzer nicht möglich.',
    loadUsersFailed: 'Die Benutzerliste konnte nicht geladen werden.',
    moduleToggleFailed: 'Der Modulzugriff konnte nicht geändert werden.',
    noUsersFound: 'Kein Benutzer entspricht dieser Suche.',
    pageOf: 'Seite {{page}} von {{total}}',
    nextPage: 'Weiter',
    notAuthorizedTitle: 'Administratorrechte erforderlich',
    notAuthorizedDescription:
      'Diese Seite ist nur für Plattform-Administratoren verfügbar.',
    impersonationBannerTitle: 'Support-Sitzung.',
    impersonationBannerViewing: 'Sie sehen das Konto von',
    impersonationBannerSignedInAs: '— angemeldet als',
    returnToUserList: 'Zurück zur Benutzerliste',
    stopImpersonationFailed: 'Die Support-Sitzung konnte nicht beendet werden.',
  },
};
