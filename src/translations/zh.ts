export default {
  common: {
    appName: 'SpheroSeg',
    loading: '加载中...',
    save: '保存',
    cancel: '取消',
    apply: '应用',
    dismiss: '关闭',
    delete: '删除',
    edit: '编辑',
    actions: '操作',
    show: '显示',
    hide: '隐藏',
    create: '创建',
    search: '搜索',
    error: '错误',
    success: '成功',
    back: '返回',
    signIn: '登录',
    signUp: '注册',
    signOut: '退出登录',
    settings: '设置',
    profile: '个人资料',
    dashboard: '控制台',
    project: '项目',
    projects: '项目',
    polygon: '多边形',
    newProject: '新项目',
    upload: '上传',
    uploadImages: '上传图像',
    recentAnalyses: '最近分析',
    noProjects: '未找到项目',
    noImages: '未找到图像',
    createYourFirst: '创建您的第一个项目开始使用',
    tryAgain: '重试',
    cancelling: '正在取消...',
    deleting: '正在删除...',
    retry: '重试',
    retrying: '重试中...',
    retryAttempt: '第 {{attempt}} 次重试，共 {{max}} 次',
    retryingIn: '{{seconds}} 秒后重试...',
    nextRetryIn: '{{seconds}}s 后下次重试',
    operationFailed: '操作失败',
    unexpectedError: '发生了意外错误',
    failedToLoad: '加载失败',
    loadingFailed: '加载失败。请重试。',
    networkError: '网络错误。请检查您的连接。',
    refreshPage: '刷新页面',
    tryAgainLater: '请稍后再试',
    email: '邮箱',
    password: '密码',
    name: '名称',
    description: '描述',
    date: '日期',
    status: '状态',
    images: '图像',
    image: '图像',
    projectName: '项目名称',
    projectDescription: '项目描述',
    theme: '主题',
    language: '语言',
    light: '浅色',
    dark: '深色',
    system: '系统',
    account: '账户',
    notifications: '通知',
    passwordConfirm: '确认密码',
    manageAccount: '管理您的账户',
    documentation: '文档',
    changePassword: '更改密码',
    deleteAccount: '删除账户',
    termsOfService: '服务条款',
    privacyPolicy: '隐私政策',
    createAccount: '创建账户',
    signInToAccount: '登录到您的账户',
    sort: '排序',
    no_preview: '无预览',
    openMenu: '打开菜单',
    logOut: '退出登录',
    pageNotFound: '哎呀！页面未找到',
    returnToHome: '返回主页',
    next: '下一个',
    copy: '复制',
    noImage: '无图像',
    untitledImage: '无标题图像',
    rename: '重命名',
    getStarted: '开始使用',
    learnMore: '了解更多',
    close: '关闭',
    redirectingToDashboard: '正在重定向到仪表板...',
  },
  landing: {
    hero: {
      eyebrow: '生物医学图像分割 · 捷克科学院信息论与自动化研究所（ÚTIA）',
      title: '为您拍摄的每一种样本提供分割。',
      subtitle:
        '球状体及其解体、划痕实验伤口、精子形态、微管纤维、微胶囊、神经元及其突起——每一类都有各自训练的模型，全部共用一个编辑器，导出格式 ImageJ、COCO 和 YOLO 都能直接读取。',
      getStarted: '开始使用',
      learnMore: '看看它支持什么',
      backupNoticeTitle: '请自行保留图像副本。',
      backupNotice:
        '上传的图像文件不做备份。您的账户、项目和分割结果每日备份。',
    },
    specimens: {
      trayLabel: '选择样本',
      spheroid: {
        label: '球状体',
        detail:
          '明场，2048 × 2048。一个肿瘤球状体，由 HRNet 用红色勾出轮廓——正是编辑器交给您修改的那条轮廓。',
        alt: '单个肿瘤球状体的明场显微图像，分割轮廓以红色绘出。',
      },
      disintegration: {
        label: '解体中的球状体',
        detail:
          '明场，2048 × 2048，解体实验第 48 小时。致密核心为绿色，从核心脱离的每一个细胞为红色。核心外占比与解体指数正是由这一区分计算得出。',
        alt: '正在解体的球状体明场显微图像，致密核心以绿色勾出，每个脱离的细胞以红色勾出。',
      },
      wound: {
        label: '划痕实验伤口',
        detail:
          '划痕实验，2048 × 2048。开放伤口是红色边界；其中的细胞岛为蓝色，会从伤口面积中扣除。',
        alt: '划痕实验显微图像，开放伤口以红色勾出，其中四个细胞岛以蓝色勾出。',
      },
      sperm: {
        label: '精子形态',
        detail:
          '明场，1360 × 1024。每个细胞用三条折线而非一个整块来描画——头部绿色、中段琥珀色、尾部青色——因此每一段都能单独测量。',
        alt: '两个精子的明场显微图像，每个都由三条彩色折线描画：绿色头部、琥珀色中段、青色尾部。',
      },
      microtubule: {
        label: '微管纤维',
        detail:
          'IRM 时间序列，第 30 帧。每根纤维都有自己的中心线，颜色来自轨迹编号，并在整段采集中保持不变，因此 kymograph 跟踪的是同一根纤维，而不是当时最近的那一根。',
        alt: '干涉反射显微镜下的微管图像，每根纤维由各自颜色的中心线描画。',
      },
      microcapsule: {
        label: '微胶囊',
        detail:
          '明场，1280 × 1024。两个完整的胶囊以红色勾出——面积、周长和圆整度只对它们计算。被画面边缘截断的胶囊没有红色轮廓：模型会标记它们，统计也会把它们排除在外。',
        alt: '微胶囊的明场显微图像，两个完整胶囊以红色勾出，被画面边缘截断的没有轮廓。',
      },
      neurite: {
        label: '神经突与胞体',
        detail:
          '共聚焦荧光，微管蛋白通道——取自 6657 × 6664 画面的 1400 × 1400 区域。每个神经元被分成两类：胞体为品红色，它伸出的每一条突起为青色，因此胞体计数与突起长度是分开测量的，而不是并作一团。',
        alt: '培养神经元的共聚焦荧光显微图像，每个胞体以品红色勾出，从胞体辐射出的突起以青色勾出。',
      },
    },
    about: {
      badge: '由谁开发',
      title: '这个平台从何而来',
      developedByIntro:
        '我们的平台由捷克技术大学布拉格核科学与物理工程学院（FJFI）博士研究生、捷克科学院信息理论与自动化研究所（ÚTIA）研究员Ing.',
      developerName: 'Michal Průšek',
      developedByRest:
        '开发，在Ing. Adam Novozámský博士和Ing. Filip Šroubek教授的指导下完成。',
      description2:
        '该项目是与布拉格化工大学生物化学和微生物学研究所 Ing. Silvie Rimpelová 博士团队合作的项目（VŠCHT Praha）。',
      description3:
        '它从肿瘤球状体起步，随着合作者带来的实验不断扩展：解体实验、划痕实验伤口、精子形态、微管时间序列、微胶囊和培养神经元。每一种样本类型都有自己训练的模型、自己的指标和自己的导出格式——而它们背后是同一个编辑器。',
      contactText: '如有疑问，请联系我们',
      supportText: '如果您愿意为本项目提供资金支持，请写信至',
    },
    citation: {
      badge: '引用',
      title: '如何引用 SpheroSeg',
      intro:
        '如果 SpheroSeg 对您的研究有所帮助，请引用它。引用内容取决于您使用的模块，请在下方选择：',
      copyBibtex: '复制 BibTeX',
      copied: 'BibTeX 已复制到剪贴板',
      copyFailed: '复制失败。请手动选择并复制文本。',
      modulesLabel: '模块',
      otherModule: '其他模块 / SpheroSeg 整体',
      notes: {
        dinov3:
          '这些权重是 DINOv3 的衍生作品，依据 DINOv3 许可证分发：如发表使用这些权重得到的结果，须注明使用了 DINOv3。',
      },
    },
    acknowledgments: {
      badge: '致谢',
      title: '特别感谢',
      lukasIntro: '感谢',
      lukasName: 'Lukáš Veškrna',
      lukasContribution: '为本平台贡献了完整的伤口愈合分割模块。',
      visitPage: '访问页面',
      // Heading only: the e-INFRA CZ formula itself is shown in English
      // in every locale (src/lib/einfraAcknowledgement.ts).
      computeLabel: '计算资源',
    },
    cta: {
      title: '带上您自己的图像。',
      subtitle:
        '创建项目、选择样本类型、上传一组图像。模型在 GPU 上运行，结果直接在编辑器中打开，随时可以修改。',
      cardDescription: '注册已开放——无需邀请',
      createAccount: '创建您的账户',
    },
    features: {
      badge: '它能做什么',
      title: '一个编辑器，无论载玻片上是什么',
      subtitle:
        '每种样本类型都有各自的模型和指标。此后的一切——编辑、跨帧跟踪、导出——都是同一套流程。',
      cards: {
        models: {
          title: '每种样本类型各有模型',
          description:
            '创建项目时选择样本类型，系统只会提供与之匹配的模型。仅球状体就有五个，从 200 毫秒的 U-Net 到用于陌生显微镜图像的 Mamba 瓶颈结构。',
        },
        stacks: {
          title: '时间序列与图像堆栈，不只是单张图片',
          description:
            'MP4、AVI、MOV、MKV 和 WebM，多页 TIFF 以及 Nikon ND2 都作为单个条目上传，并展开为逐帧图像。多通道采集会保留各个通道，由您决定模型读取哪一个。',
        },
        tracking: {
          title: '拖动帧滑块也不会丢失的身份',
          description:
            '微管在相邻帧之间按曲线几何进行匹配，因此一根纤维在整段采集中保持相同的编号和颜色——kymograph 测量的正是那根纤维，而不是当时最近的一根。',
        },
        corrections: {
          title: '任何地方都能手动修正',
          description:
            '拖动顶点、把粘连的对象切成两个、沿轮廓添加点、连接两条折线、重新标注类别。这些修改会随图像一起保存，而不只是留在浏览器里。',
        },
        measurements: {
          title: '数据，存成其他工具打得开的文件',
          description:
            '面积、周长、Feret 直径、折线长度和逐通道强度，可导出为 XLSX，同时支持 COCO、YOLO、ImageJ ROI 集和 CVAT 标注。',
        },
        batch: {
          title: '按整个实验的规模设计',
          description:
            '最多 10 000 张图像的批次在 GPU 上运行，队列会降低刚刚处理过的用户的优先级，因此一段 600 帧的时间序列不会把其他人挡住。',
        },
      },
    },
  },
  dashboard: {
    manageProjects: '管理您的研究项目和分析',
    projectGallery: '项目库',
    projectGalleryDescription: '浏览和管理您的所有分割项目',
    statsOverview: '统计概览',
    totalProjects: '项目总数',
    activeProjects: '活跃项目',
    totalImages: '图像总数',
    totalAnalyses: '分析总数',
    lastUpdated: '最后更新',
    noProjectsDescription: '您还没有创建任何项目。创建您的第一个项目开始使用。',
    noImagesDescription: '上传一些图像开始使用',
    searchProjectsPlaceholder: '搜索项目和文件夹…',
    searchResults: '在所有文件夹中找到 {{count}} 个与“{{query}}”匹配的结果',
    searchNoResults: '所有文件夹中都没有匹配此名称的项目。',
    clearSearch: '清除搜索',
    searchImagesPlaceholder: '按名称搜索图像...',
    sortBy: '排序方式',
    name: '名称',
    lastChange: '最后修改',
    status: '状态',
    stats: {
      totalProjects: '项目总数',
      totalProjectsDesc: '进行中的研究',
      processedImages: '已处理图像',
      processedImagesDesc: '成功分割',
      uploadedToday: '今日上传',
      uploadedTodayDesc: '显微图像',
      storageUsed: '已用存储',
      totalSpaceUsed: '总使用空间',
      averagePerImage: '每张图像约 {{size}} MB',
      loadFailed: '无法加载统计数据。请刷新页面重试。',
    },
    completed: '已完成',
    processing: '处理中',
    pending: '等待中',
    failed: '失败',
    storageUsed: '已用存储',
  },
  projects: {
    createProject: '创建新项目',
    createProjectDesc: '添加新项目来组织您的显微图像和分析。',
    projectType: '项目类型',
    selectProjectType: '选择项目类型…',
    renameProject: '重命名项目',
    projectRenamed: '项目已重命名',
    projectRenameFailed: '无法重命名项目',
    projectTypeUpdated: '项目类型已更新',
    failedToUpdateProject: '无法更新项目',
    changeProjectType: '更改项目类型',
    pixelSize: '像素尺寸 (µm/px)',
    pixelSizeUnset: '未设置',
    pixelSizeHint:
      '像素尺寸在 0.64 至 2.56 µm/px 之间的图像会重采样到球体解体模型验证时使用的 1.28 µm/px；其他图像按上传时的尺度分割，1.28 µm/px 的 2048 × 2048 图像无需任何处理。仅适用于新的分割。',
    pixelSizeHintFilopodia:
      'MEDUSA 会将每帧重采样到训练所用的 0.0968 µm/px。若影片的 TIFF 记录了像素尺寸，则逐帧使用；此处的值作为备用。没有像素尺寸的帧不会被分割。',
    pixelSizeInvalid:
      '请输入 {{min}} 到 {{max}} µm/px 之间的像素尺寸，或留空。',
    pixelSizeUpdated: '像素尺寸已保存；适用于新的分割',
    pixelSizeUpdateFailed: '无法保存像素尺寸',
    typeChangeSegmentationsWarning:
      '{{count}} 个现有分割可能不再符合 "{{type}}" 导出格式。重新分割以更新指标。',
    verified: '已验证',
    toggleVerified: '切换验证状态',
    projectVerified: '项目已标记为已验证',
    projectUnverified: '已取消项目验证标记',
    failedToUpdateVerified: '无法更新验证状态',
    types: {
      spheroid: '球体（标准）',
      spheroid_invasive: '分解球体',
      wound: '伤口愈合',
      sperm: '精子',
      microtubules: '微管',
      microcapsule: '微胶囊',
      neurite: '神经突与胞体',
      filopodia: 'MEDUSA',
    },
    projectNamePlaceholder: '例如：HeLa 细胞，3 号板',
    projectDescPlaceholder: '例如：耐药性筛选，48 小时时间序列',
    creatingProject: '创建中...',
    duplicateProject: '复制',
    shareProject: '分享',
    deleteProject: '删除',
    openProject: '打开项目',
    confirmDelete: '您确定要删除此项目吗？',
    projectCreated: '项目创建成功',
    projectDeleted: '项目删除成功',
    viewProject: '查看项目',
    projectImages: '项目图像',
    projectSelection: '项目选择',
    selectProject: '选择项目',
    imageDeleted: '图像删除成功',
    deleteImageError: '删除图像失败',
    deleteImageFailed: '图像删除失败',
    imagesQueuedForSegmentation: '{{count}} 张图像已添加到分割队列',
    imageQueuedForResegmentation: '图像已添加到重新分割队列',
    errorAddingToQueue: '添加到队列时出错',
    imageAlreadyProcessing: '图像正在处理中',
    processImageFailed: '图像处理失败',
    selected: '已选择 {{count}} 个',
    deleteSelected: '删除所选',
    segmentationCompleted: '图像分割已完成',
    segmentationFailed: '分割失败',
    segmentationStarted: '分割已开始',
    segmentationCompleteWithCount: '分割完成！找到 {{count}} 个对象',
    failedToLoadProjects: '加载项目失败',
    projectNameRequired: '请输入项目名称',
    mustBeLoggedIn: '您必须登录才能创建项目',
    failedToCreateProject: '创建项目失败',
    serverResponseInvalid: '服务器响应无效',
    projectCreatedDesc: '"{{name}}" 已准备好添加图像',
    descriptionOptional: '描述（可选）',
    noDescriptionProvided: '未提供描述',
    deleteDialog: {
      title: '确认删除',
      description: '您确定要删除 {{count}} 张所选图片吗？此操作无法撤消。',
    },
    deleteProjectDialog: {
      title: '删除项目？',
      description: '删除“{{name}}”及其所有图像和分割结果？此操作无法撤消。',
    },
    deleteImageDialog: {
      title: '删除图像？',
      description: '删除“{{name}}”及其分割结果？此操作无法撤消。',
      videoTitle: '删除视频？',
      videoDescription:
        '删除视频“{{name}}”及其所有帧和分割结果？此操作无法撤消。',
    },
    selectProjectHeader: '选择项目',
    noProjects: '未找到项目',
  },
  errors: {
    noProjectOrUser: '错误：未选择项目或用户',
    unknown: '未知错误',
    network: '网络连接错误。请检查您的互联网连接。',
    unauthorized: '访问被拒绝。请重新登录。',
    forbidden: '您没有权限执行此操作。',
    notFound: '请求的资源未找到。',
    conflict: '此邮箱已被注册。请尝试登录或使用其他邮箱。',
    invalidCredentials: '邮箱或密码错误。请检查您的登录凭据。',
    validation: '验证错误。请检查您的输入。',
    general: '发生了意外错误。请重试。',
    server: '服务器错误。请稍后重试。',
    timeout: '请求超时。请重试。',
    sessionExpired: '您的会话已过期。请重新登录以继续。',
    tooManyRequests: '请求过多。请稍等片刻后重试。',
    serverUnavailable: '服务暂时不可用。请几分钟后重试。',
    clientError: '请求错误。请检查您的输入并重试。',
    emailAlreadyExists: '此邮箱已被注册。请尝试登录或使用其他邮箱。',
    validationErrors: {
      projectNameRequired: '请输入项目名称',
      projectTypeRequired: '请选择项目类型',
      loginRequired: '您必须登录才能创建项目',
      emailRequired: '邮箱是必需的',
      passwordRequired: '密码是必需的',
      invalidEmail: '请输入有效的邮箱地址',
      passwordTooShort: '密码必须至少6个字符',
      passwordsDoNotMatch: '密码不匹配',
      confirmationRequired: '请确认您的操作',
      fieldRequired: '此字段是必需的',
    },
    operations: {
      loadProject: '无法加载项目。请检查您的连接并重试。',
      saveProject: '无法保存项目更改。请重试。',
      uploadImage: '无法上传图像。请检查文件格式和大小。',
      deleteImage: '无法删除图像。请尝试刷新页面并重复操作。',
      processImage: '图像处理失败。请尝试其他图像或联系支持。',
      segmentation: '分割失败。请尝试使用不同的模型或调整设置。',
      export: '数据导出失败。请检查数据是否可用。',
      login: '登录失败。请检查您的邮箱和密码。',
      logout: '退出登录失败。请尝试关闭浏览器。',
      register: '注册失败。该邮箱可能已被使用。',
      updateProfile: '无法更新个人资料。请验证提供的信息。',
      changePassword: '无法更改密码。请验证您的当前密码。',
      deleteAccount: '无法删除账户。请联系支持以获得帮助。',
      resetPassword: '密码重置失败。请检查提供的邮箱地址。',
      updateConsent: '无法更新同意偏好设置。请重试。',
      unshareProject: '无法从共享项目中移除项目',
      deleteProject: '无法删除项目。请确保您有必要的权限。',
    },
    deleteAnnotations: '删除标注失败',
    deleteImages: '删除所选图像失败',
    contexts: {
      dashboard: '仪表板错误',
      project: '项目错误',
      image: '图像错误',
      segmentation: '分割错误',
      export: '导出错误',
      auth: '身份验证错误',
      profile: '配置文件错误',
      settings: '设置错误',
    },
  },
  images: {
    uploadImages: '上传图像或视频',
    dragDrop: '将图像或视频拖放到这里',
    clickToSelect: '或点击选择文件',
    acceptedFormats:
      '图像：JPEG、PNG、TIFF、BMP（最大 20 MB）— 视频：MP4、AVI、MOV、MKV、WebM、ND2、多页 TIFF（最大 100 GB）',
    uploadProgress: '上传进度',
    readyToUpload: '准备上传',
    uploadingTo: '请先选择项目',
    currentProject: '当前项目',
    autoSegment: '上传后自动分割图像',
    uploadCompleted: '上传完成',
    uploadFailed: '上传失败',
    imagesUploaded: '图像上传成功',
    imagesFailed: '图像上传失败',
    viewAnalyses: '查看分析',
    noAnalysesYet: '暂无分析',
    runAnalysis: '运行分析',
    viewResults: '查看结果',
    dropImagesHere: '将文件放在这里...',
    selectProjectFirst: '请先选择项目',
    registerChannels: {
      promptTitle: '配准通道？',
      help: '上传时通过将每个通道对齐到第一个通道来校正通道间的微小偏移（仅平移）。',
      confirm: '配准并上传',
      decline: '不配准直接上传',
      confirmNext: '配准',
      declineNext: '不配准',
    },
    flatField: {
      promptTitle: '校正不均匀照明？',
      help: 'TIRF 光在视野中心比边缘更强，因此同一根微管在中心看起来更亮。如果选择“是”，上传时会直接校正图像本身：编辑器、分割、时空图和导出的强度都将使用校正后的图像。此后无法关闭；原始数据按采集时的样子保留。校正需要一张荧光溶液图像，拍摄时使用相同的物镜、激光、TIRF 角度和放大倍率，并使用与影像相同的相机芯片区域；若两个文件均为 .nd2，也可使用更大的区域。影像本身不能作为参考：原始 TIRF 图像主要是相机偏置，因此即使照明不均匀，看起来也很均匀。',
      decline: '否，按原样上传',
      confirm: '是，校正图像',
      upload: '校正并上传',
      pick: '选择参考文件',
      pickHint:
        '每个荧光通道一个荧光溶液的 .nd2 或 .tif 文件，按激光谱线（如 488）或波长匹配。单通道 .tif 需在文件名中注明谱线（InSol 488.tif）。IRM 从不校正。',
      remove: '移除 {{name}}',
      needReference: '请选择参考文件，或返回并在不校正的情况下上传。',
      stillImages:
        '仅校正视频和图像堆栈（.nd2、多页 .tif）；单张图像按原样上传。',
      tooLarge: '{{name}} 超过 1 GB；溶液参考通常只有几帧。',
      tooMany: '最多 {{max}} 个参考文件。',
      wrongType: '{{name}}：参考文件必须是 .nd2 或 .tif 文件。',
      applied: '{{file}}：{{channels}} 的图像已进行不均匀照明校正。',
      notApplied:
        '{{file}}：{{channel}} 的图像未进行不均匀照明校正，保持采集时的原样，{{reason}}。',
      nothingToCorrect:
        '{{file}}：未做不均匀照明校正，该文件中没有荧光视频通道。',
      reason: {
        noReference: '没有匹配的参考文件（请在通道名中写明激光谱线，单通道文件也可写在文件名中，例如 488）',
        ambiguous: '有多个参考匹配：请为其激光谱线只上传一张溶液图像',
        unreadable: '无法读取参考文件',
        sizeMismatch: '参考图像的帧尺寸不同',
        otherSetup:
          '参考图像使用了其他相机、相机模式或放大倍率，或其芯片区域未覆盖影像',
        unsupportedData: '其帧不是相机原始计数',
        noPlanes: '没有可用于估计相机偏置的帧',
        weakReference: '相对于影像的背景，参考图像太暗，无法得到可靠的分布',
        badFit:
          '参考图像中看不出清晰的照明分布（是否是样品图像而非溶液图像？）',
        otherLine: '参考文件属于另一条激光线',
        irmChannel: '其文件记录它使用的是 IRM 光路',
        lineConflict: '通道名称与文件中存储的激光谱线不一致',
        notSmooth: '参考图像不平滑（气泡、边缘或杂质）',
        saturated: '参考图像已饱和（过曝）',
        offsetMismatch: '参考图像是在不同的相机设置下采集的',
        other: '无法完成校正',
      },
      timeApart:
        '{{file}}：{{channel}} 的参考图像与视频的采集时间相差 {{hours}} 小时。如果其间显微镜重新校准过，请重新采集。',
      otherAngle:
        '{{file}}：{{channel}} 的参考图像是在另一个 TIRF 角度下拍摄的（参考 {{reference}}，影像 {{video}}），其光照分布可能不同。为了可靠校正，请在影像的角度下拍摄溶液。',
      levelUncertain:
        '{{file}}：{{channel}} 已校正，但影像中几乎没有可用于判断无光水平的暗背景，因此较暗处可能相差几个计数。',
    },
    projectRequired: '您必须先选择项目才能上传图像',
    pending: '等待中',
    uploading: '上传中',
    processing: '处理中',
    complete: '完成',
    error: '错误',
    imageDeleted: '图像删除成功',
    deleteImageFailed: '删除图像失败',
    deleteImageError: '删除图像时出错',
    imageAlreadyProcessing: '图像正在处理中',
    processImageFailed: '图像处理失败',
    upload: {
      inProgress: '上传进行中。您可以继续工作——在右下角查看进度。',
      uploading: '正在上传 {{success}}/{{total}} 个文件',
      completed: '{{count}} 个文件上传成功',
      completedWithFailures: '{{success}} 个已上传，{{failed}} 个失败',
      failed: '上传失败',
      cancelled: '上传已取消',
      cancelButton: '取消上传',
      preparing: '准备上传 {{count}} 个文件...',
      /** Status line under the upload bar. Composed as a KEY in the
       *  upload state machine (which lives outside LanguageProvider and
       *  therefore cannot translate) and rendered here. */
      op: {
        interrupted: '页面刷新导致上传中断',
        uploadingFile: '正在上传（{{index}}/{{total}}）',
        processingFile: '正在处理（{{index}}/{{total}}）',
        completedSummary: '上传完成：成功 {{success}} 个，失败 {{failed}} 个',
        preparing: '准备上传 {{count}} 个文件...',
        uploadingVideo: '正在上传视频 {{index}}/{{total}}',
        processingOnServer: '正在服务器上处理',
        uploadedWithFailures: '已上传 {{uploaded}} 个，失败 {{failed}} 个',
        uploadedOk: '{{count}} 个文件上传成功',
        uploadingFiles: '正在上传 {{count}} 个文件...',
        countUploaded: '已上传 {{count}} 个',
        countFailed: '失败 {{count}} 个',
        countCancelled: '已取消 {{count}} 个',
        noFiles: '未处理任何文件',
        retryingChunk: '正在重试分块 {{index}}（第 {{attempt}} 次）',
        processingChunk: '正在处理第 {{index}}/{{total}} 个分块',
        chunksDone: '已完成 {{done}}/{{total}} 个分块',
        uploadingChunk: '正在上传第 {{index}}/{{total}} 个分块',
        persistingOriginal: '正在保存原始文件',
        extractingFramesStart: '正在提取帧',
        extractingFrames: '正在提取帧 {{current}}/{{total}}',
        extractingFramesPct: '正在提取帧（{{percent}}%）',
        correctingDrift: '正在校正漂移',
        correctingDriftPosition: '正在校正漂移（位置 {{index}}/{{total}}）',
        position: '位置 {{index}}/{{total}}',
        generatingThumbnail: '正在生成缩略图',
        flatField: '正在校正不均匀照明',
        persistingPositions: '正在保存位置',
        videoReady: '视频已就绪',
      },
      alreadyInProgress: '该项目已有上传正在进行中',
      remaining: '~剩余 {{time}}',
      project: '项目：',
      view: '查看',
      filesProgress: '{{success}}/{{total}} 个文件 ({{percent}}%)',
      chunkProgress: '分块 {{current}}/{{total}}',
    },
  },
  specimens: {
    preview: {
      byModel: '该模型分割过的真实图像，以及它输出的轮廓。',
      byType: '此项目类型的真实图像，以及对应模型输出的分割结果。',
      alt: '{{type}} 类型的示例图像，附 {{model}} 输出的分割结果。',
    },
  },
  settings: {
    manageSettings: '管理您的账户偏好',
    appearance: '外观',
    api: 'API',
    apiKeys: {
      title: 'API 密钥',
      description:
        'API 密钥允许脚本和其他程序通过公共 API 以您的名义使用 SpheroSeg。密钥仅适用于 API：不能用它登录应用、更改账户或管理其他密钥。',
      createTitle: '创建密钥',
      nameLabel: '名称',
      namePlaceholder: '例如：分析流程',
      expiryLabel: '有效期',
      expiryNever: '永不过期',
      expiryDays: '{{days}} 天后',
      create: '创建密钥',
      creating: '正在创建…',
      createdTitle: '您的新 API 密钥',
      createdWarning:
        '请立即复制。系统只保存密钥的哈希值，因此之后无法再次显示。',
      copy: '复制',
      copied: '已复制到剪贴板',
      copyFailed: '复制失败，请选中密钥后手动复制。',
      done: '我已保存',
      listTitle: '您的密钥',
      empty: '您还没有 API 密钥。',
      colName: '名称',
      colKey: '密钥',
      colCreated: '创建时间',
      colLastUsed: '上次使用',
      colExpires: '过期时间',
      neverUsed: '从未',
      noExpiry: '永不过期',
      expired: '已过期',
      revoke: '撤销',
      revokeTitle: '撤销此密钥？',
      revokeDescription:
        '所有使用密钥“{{name}}”的程序将立即停止工作。此操作无法撤销。',
      revoked: 'API 密钥已撤销',
      loadFailed: '无法加载您的 API 密钥',
      createFailed: '无法创建 API 密钥',
      revokeFailed: '无法撤销 API 密钥',
      limitReached: '您已达到 {{max}} 个密钥的上限。请撤销不再使用的密钥。',
      impersonationForbidden: '模拟用户期间无法创建或撤销 API 密钥。',
      usageTitle: '使用密钥',
      usageDescription: '在每个请求的 Authorization 请求头中发送密钥：',
    },
    themeSettings: '主题设置',
    systemDefault: '系统默认',
    languageSettings: '语言设置',
    selectLanguage: '选择语言',
    accountSettings: '账户设置',
    notificationSettings: '通知设置',
    emailNotifications: '邮件通知',
    pushNotifications: '推送通知',
    profileSettings: '个人资料设置',
    profileUpdated: '个人资料更新成功',
    profileUpdateFailed: '个人资料更新失败',
    saveChanges: '保存更改',
    savingChanges: '保存中...',
    notifications: {
      projectUpdates: '项目更新',
      analysisCompleted: '分析完成',
      newFeatures: '新功能',
      marketingEmails: '营销邮件',
      billing: '账单通知',
    },
    personal: '个人信息',
    fullName: '全名',
    organization: '组织',
    department: '部门',
    publicProfile: '公开资料',
    bio: '个人简介',
    makeProfileVisible: '让其他研究人员可以看到我的资料',
    dangerZone: '危险区域',
    deleteAccountWarning:
      '一旦删除账户，就无法恢复。您的所有数据将被永久删除。',
    currentPassword: '当前密码',
    newPassword: '新密码',
    confirmNewPassword: '确认新密码',
    modelSelection: {
      models: {
        hrnet: {
          name: 'HRNet',
          description: '快速高效的实时分割模型',
        },
        cbam: {
          name: 'CBAM-ResUNet',
          description: '具有注意力机制的精确分割模型',
        },
        unet_spherohq: {
          name: 'UNet (SpheroHQ)',
          description:
            '在SpheroHQ数据集上表现最佳 - 专为球体分割优化，速度和精度平衡 (~0.25秒/图像, 10图像/秒)',
        },
        spheroid_disintegration: {
          name: '球体解体',
          description:
            'UNet++ 搭配 EfficientNet-B5 编码器——对解体球体进行3类分割（背景/冠状层/致密核心）；直接预测核心，核心外占比与解体指数均以其为基准（约0.7秒/图像）',
        },
        segformer: {
          name: 'SegFormer',
          description:
            '基于 Transformer 的模型（SegFormer-B0），用于明场球体分割——精度最高（93% IoU）且速度极快（约 13 毫秒/图像）',
        },
        mamba_unet: {
          name: 'Mamba-UNet',
          description:
            '带双向 Mamba（状态空间）瓶颈的 U-Net——在分布外图像上鲁棒性最佳（未知光学、药物处理、异常形态）',
        },
        sperm: {
          name: '精子形态学',
          description:
            '精子形态学模型，含骨架提取功能，用于测量头部、中段和尾部',
        },
        sperm_2part: {
          name: '精子形态（头部 + 尾部）',
          description: '两部分精子模型：测量头部和尾部，不单独划分中段',
        },
        wound: {
          name: '伤口愈合（划痕实验）',
          description:
            '使用MiT-B5（SegFormer）编码器的U-Net，用于划痕实验显微镜中的二进制伤口分割（A5000上约32毫秒，外部测试集上90% IoU）',
        },
        microtubule: {
          name: '微管 (ResEnc-M + 曲率约束实例化)',
          description:
            '面向 IRM 微管延时实验的实例分割。nnU-Net ResEnc-M 网络预测纤维前景，再由曲率约束实例化算法将其分离为单条中线，每个交叉点都在 0.25 rad/px 的硬性曲率上限下求解。完全基于合成图像训练，无需任何人工标注。约 0.6–2.5 秒/帧；本平台唯一原生输出折线的模型。',
        },
        microcapsule: {
          name: 'Microcapsule',
          description:
            '面向明场显微镜中微胶囊（圆形对象）的实例分割。基于 Meta SAM 3 蒸馏的紧凑型 U-Net 为每个胶囊返回一条清晰的全分辨率轮廓，并通过分水岭算法分离相接触的胶囊；被图像边缘截断的胶囊不计入指标（面积、周长、紧实度）。',
        },
        neurite_soma: {
          name: 'Neurite / Soma (nnU-Net ResEnc-M)',
          description:
            '面向荧光显微镜中神经元的两类语义分割 — 神经突（突起）与胞体（细胞体）— 仅使用微管蛋白通道。nnU-Net v2 ResEnc-M，3 折集成，配合镜像 TTA 以及针对神经突类别的 clDice 拓扑损失项。留出集 Dice 为 0.832（神经突）/ 0.915（胞体）。',
        },
        neurite_soma_merged: {
          name: '神经突 / 胞体 – nnU-Net（合并通道）',
          description:
            '神经元的两类语义分割（神经突和胞体），适用于把多个通道合在一起才能看清细胞的荧光图像。分割前勾选通道；每个通道按自身噪声归一化，再合并成一幅灰度图像，由 nnU-Net v2 ResEnc-M 的 4 折集成进行分割。留出图像上的 Dice：神经突 0.843 / 胞体 0.879。染色较弱时只能找到部分神经突，且常常找不到胞体，因此请在编辑器中检查这类图像。',
        },
        neurite_soma_classical: {
          name: 'Neurite / Soma – 经典方法（合并通道）',
          description:
            '无需训练的经典神经突与胞体分割方法，适用于只有把多个通道合在一起才能看清细胞的荧光图像。分割前由您勾选通道；每个通道按自身噪声归一化，再合并成一幅灰度图像。神经突由 Meijering 脊线滤波器得到，胞体由宽度与形状检验得到。在 CPU 上运行，每幅 1024 × 1024 画面约一秒。暗淡、弥散的胞体只有部分时候能被找到——请在编辑器中检查。',
        },
        medusa: {
          name: 'MEDUSA (filopodia)',
          description: '丝状伪足分割与追踪（限制访问）',
        },
      },
    },
    detectHoles: '检测空洞',
    detectHolesDescription: '启用细胞内部结构和空洞的检测',
    modelSelected: '模型选择成功',
    modelSettingsSaved: '模型设置保存成功',
    modelSize: {
      small: '小',
      medium: '中',
      large: '大',
    },
    modelDescription: {
      hrnet: '速度与质量均衡的模型 (E2E ~309ms, 4.9 图像/秒)',
      cbam_resunet: '具有注意力机制的最精确分割 (E2E ~482ms, 2.7 图像/秒)',
      unet_spherohq:
        '优化后最快的模型！非常适合实时处理 (E2E ~286ms, 5.5 图像/秒)',
      spheroid_disintegration:
        'UNet++ / EfficientNet-B5 三类模型（背景/冠状层/核心），用于解体球体；直接预测致密核心，核心外占比与解体指数均以其为基准（3070万参数）',
      segformer:
        '基于 Transformer 的 SegFormer-B0 模型，在 SpheroMix 数据集上训练。平台中球体分割精度最高（93% IoU），同时是体积最小、速度最快的模型（约 13 毫秒/图像）。',
      mamba_unet:
        '带双向 Mamba（状态空间）瓶颈的 U-Net（9075 万参数）。平台中最佳的分布外泛化能力（HTS-Seg IoU 0.587）——专为外部实验室、未知光学、药物处理和异常球体形态而设计。',
      sperm: '精子形态模型，通过骨架提取测量头部、中段和尾部',
      sperm_2part:
        '两部分精子模型（头部 + 尾部，无中段）。与精子形态模型架构相同，在仅标注头部和尾部的精子上微调。',
      wound:
        '用于划痕实验显微镜的伤口分割的U-Net + MiT-B5（SegFormer编码器）模型。每张图像一个二进制伤口区域；非常适合愈合速度的时间延迟拍摄。',
      microtubule:
        '面向 IRM 显微镜的微管实例分割。nnU-Net ResEnc-M 网络，曲率约束实例化，原生折线输出，并支持几何跨帧跟踪。',
      microcapsule:
        '紧凑型 U-Net（由 Meta SAM 3 蒸馏）用于微胶囊实例分割 — 输出每个胶囊的面积、周长和紧实度，被图像边缘截断的胶囊不计入指标。',
      neurite_soma:
        'nnU-Net v2 ResEnc-M（2D，3 折集成）用于荧光显微镜中的神经突与胞体分割。读取微管蛋白通道；留出集 Dice 为 0.832（神经突）/ 0.915（胞体）。基于 Leica 共聚焦数据训练，像素尺寸约 0.180 µm/px，在其他像素尺寸下请先验证胞体计数。',
      neurite_soma_merged:
        'nnU-Net v2 ResEnc-M（2D，4 折集成），用于在由多个通道合并的荧光图像上分割神经突和胞体：勾选通道后，每个通道按自身背景噪声归一化，再合并成一幅灰度图像。留出图像上的 Dice：神经突 0.843 / 胞体 0.879，基于来自四个孔的 15 幅人工校正图像，约 0.18 µm/px。染色较弱时只能找到部分神经突，且常常找不到胞体，因此请在编辑器中检查这类图像。',
      neurite_soma_classical:
        '不使用神经网络、没有权重的经典神经突与胞体分割（Meijering 脊线滤波器加形状规则；仅用 CPU，每幅 1024 × 1024 画面约 1.3 秒）。适用于只有把多个通道合在一起才能看清细胞的荧光图像：由您勾选通道，每个通道按自身背景噪声归一化，再合并成一幅灰度图像。暗淡、弥散的胞体只有部分时候能被找到——请在编辑器中检查。',
      medusa: '丝状伪足分割与追踪（限制访问）',
    },
    dataUsageTitle: '数据使用和隐私',
    dataUsageDescription: '控制您的数据如何用于机器学习和研究',
    allowMLTraining: {
      label: '允许ML模型训练',
      description: '允许使用您的数据来训练和改进我们的分割模型',
    },
    consent: {
      privacyNotice:
        '您的隐私对我们很重要。这些设置控制您上传的图像和分割数据如何用于改进我们的ML模型。您可以随时更改这些偏好设置。',
      dataUsageNote: '选择退出的用户的数据不会包含在任何训练管道中。',
      algorithmImprovement: {
        label: '算法改进',
        description: '使用数据提升分割准确性和速度',
      },
      featureDevelopment: {
        label: '功能开发',
        description: '帮助开发新功能和能力',
      },
      lastUpdated: '最后更新',
      savePreferences: '保存同意偏好',
      savingPreferences: '保存中...',
    },
    cancel: '取消',
    deleting: '删除中...',
    deleteAccount: '删除账户',
    accountDeleted: '账户删除成功',
    deleteAccountError: '删除账户失败',
    deleteAccountDialog: {
      title: '删除账户',
      description:
        '此操作无法撤销。这将永久删除您的账户并从我们的服务器中移除您的所有数据。',
      whatWillBeDeleted: '将被删除的内容：',
      deleteItems: {
        account: '您的用户账户和个人资料',
        projects: '您的所有项目和图像',
        segmentation: '所有分割数据和结果',
        settings: '账户设置和偏好',
      },
      confirmationLabel: '请输入 {{email}} 以确认：',
      confirmationPlaceholder: '{email}',
      passwordLabel: '请输入您的密码：',
      wrongCredentials: '邮箱或密码不正确',
    },
    fillAllFields: '请填写所有必填字段',
    passwordsDoNotMatch: '密码不匹配',
    passwordTooShort: '密码至少需要6个字符',
    passwordChanged: '密码修改成功',
    passwordsMatch: '密码匹配',
    changingPassword: '修改密码中...',
    changePassword: '修改密码',
    languageUpdated: '语言更新成功',
    themeUpdated: '主题更新成功',
    appearanceDescription: '自定义应用程序外观',
    language: '语言',
    languageDescription: '选择您的首选语言',
    theme: '主题',
    themeDescription: '选择浅色、深色或系统主题',
    light: '浅色',
    dark: '深色',
    system: '系统',
    pageTitle: '设置',
    profile: '个人资料',
    account: '账户',
  },
  auth: {
    signIn: '登录',
    signUp: '注册',
    redirectingToDashboard: '正在重定向到仪表板...',
    signOut: '退出登录',
    forgotPassword: '忘记密码？',
    resetPassword: '重置密码',
    dontHaveAccount: '还没有账户？',
    alreadyHaveAccount: '已有账户？',
    signInWith: '使用以下方式登录',
    signUpWith: '使用以下方式注册',
    orContinueWith: '或继续使用',
    rememberMe: '记住我',
    emailRequired: '邮箱必填',
    passwordRequired: '密码必填',
    invalidEmail: '无效的邮箱地址',
    passwordTooShort: '密码至少需要6个字符',
    passwordsDontMatch: '密码不匹配',
    successfulSignIn: '登录成功',
    successfulSignUp: '注册成功',
    verifyEmail: '请检查您的邮箱以确认您的账户',
    successfulSignOut: '退出登录成功',
    signOutFailed: '退出登录失败，请重试。',
    checkingAuthentication: '验证身份中...',
    loadingAccount: '加载您的账户...',
    processingRequest: '处理您的请求...',
    signInToAccount: '登录您的账户',
    accessPlatform: '访问显微图像分割平台',
    emailAddress: '邮箱地址',
    emailPlaceholder: 'you@example.com',
    password: '密码',
    passwordPlaceholder: '••••••••',
    signingIn: '登录中...',
    fillAllFields: '请填写所有字段',
    signInSuccess: '登录成功',
    signInFailed: '登录失败',
    registrationSuccess: '注册成功',
    registrationFailed: '注册失败',
    logoutFailed: '退出登录失败',
    profileUpdateFailed: '个人资料更新失败',
    welcomeMessage: '欢迎使用显微图像分割平台',
    confirmationRequired: '确认文本是必需的，并且必须与您的邮箱地址相匹配',
    agreeToTerms: '登录即表示您同意我们的',
    termsOfService: '服务条款',
    and: '和',
    privacyPolicy: '隐私政策',
    createAccount: '创建您的账户',
    signUpPlatform: '注册以使用显微图像分割平台',
    confirmPassword: '确认密码',
    passwordsMatch: '密码匹配',
    passwordsDoNotMatch: '密码不匹配',
    agreeToTermsCheckbox: '我同意',
    mustAgreeToTerms: '您必须同意条款和条件',
    creatingAccount: '创建账户中...',
    alreadyLoggedIn: '您已经登录',
    alreadySignedUp: '您已经注册并登录了。',
    goToDashboard: '前往仪表板',
    signUpFailed: '注册失败',
    enterEmailForReset: '输入邮箱地址重置密码',
    sending: '发送中...',
    sendNewPassword: '发送新密码',
    emailSent: '邮件已发送',
    checkEmailForNewPassword:
      '如果该地址对应的账户存在，重置链接正在发送到您的邮箱，可能需要几分钟才能送达。',
    resetPasswordEmailSent: '如果该地址对应的账户存在，密码重置链接已发送',
    resetPasswordError: '重置密码时出错',
    backToSignIn: '返回登录',
    didntReceiveEmail: '没有收到邮件？',
    rememberPassword: '想起密码了？',
    redirectingToSignIn: 'Redirecting to sign-in...',
    tryAgain: '重试',
    tokenMissing: '缺少身份验证令牌',
    tokenExpired: '身份验证令牌已过期',
    pleaseSignInAgain: '请重新登录',
    enterNewPassword: '输入您的新密码',
    newPassword: '新密码',
    confirmPasswordPlaceholder: '确认您的密码',
    passwordRequirements: '密码长度至少为8个字符',
    resettingPassword: '正在重置密码...',
    passwordResetSuccess: '密码重置成功',
    passwordResetSuccessMessage:
      '您的密码已成功重置。您现在可以使用新密码登录。',
    invalidResetToken: '无效的重置链接',
    invalidResetTokenMessage:
      '此密码重置链接无效或已过期。请申请新的密码重置。',
    requestNewReset: '申请新的重置',
  },
  profile: {
    title: '个人资料',
    about: '关于',
    activity: '活动',
    projects: '项目',
    papers: '论文',
    analyses: '分析',
    recentProjects: '最近项目',
    recentAnalyses: '最近分析',
    accountDetails: '账户详情',
    accountType: '账户类型',
    joinDate: '加入日期',
    lastActive: '最后活跃',
    projectsCreated: '创建的项目',
    imagesUploaded: '上传的图像',
    segmentationsCompleted: '完成的分割',
    editProfile: '编辑资料',
    joined: '加入于',
    copyApiKey: '复制API密钥',
    collaborators: '协作者',
    noCollaborators: '无协作者',
    connectedAccounts: '关联账户',
    connect: '连接',
    recentActivity: '最近活动',
    noRecentActivity: '暂无最近活动',
    statistics: '统计',
    totalImagesProcessed: '处理的图像总数',
    recentPublications: '最近发表',
    viewAll: '查看全部',
    noPublications: '暂无发表文章',
    today: '今天',
    yesterday: '昨天',
    daysAgo: '天前',
    completionRate: '完成率',
    createdProject: '创建了项目',
    completedSegmentation: '完成了分割',
    uploadedImage: '上传了图像',
    avatar: {
      uploadButton: '上传头像',
      selectFile: '选择头像图片',
      cropTitle: '裁剪您的头像',
      cropDescription: '裁剪您的头像以完美适配',
      zoomLevel: '缩放级别',
      cropInstructions: '拖动以重新定位，使用滑块进行缩放',
      applyChanges: '应用更改',
      processing: '处理中...',
      invalidFileType: '无效的文件类型。请选择图片文件。',
      fileTooLarge: '文件过大。最大大小为5MB。',
      cropError: '处理图片时出错。请重试。',
      uploadSuccess: '头像上传成功',
      uploadError: '头像上传失败。请重试。',
    },
  },
  segmentation: {
    // Neurite-only editor controls.
    neurite: {
      setAsSoma: '设为胞体',
      setAsNeurite: '设为神经突',
      assignDone: '已归属 {{assigned}} 条神经突，{{unassigned}} 条未能归属',
      assignFailed: '神经突归属失败',
      somaLabel: '胞体 {{n}}',
      assign: '将神经突归属到细胞',
      assignHint: '基于当前状态的多边形运行，因此包含你的修改。',
      color: {
        label: '颜色：',
        byClass: '类别',
        byCell: '细胞',
      },
      unassignedCount: '{{count}} 条神经突无法归属到任何细胞',
      unassignedCount_other: '{{count}} 条神经突无法归属到任何细胞',
    },

    selection: {
      selectAll: '全选',
      deselectAll: '取消全选',
      selected: '已选择 {{count}} 个',
    },
    resizeSidebar: '调整面板宽度',
    // Shown when the server refuses a save as built on a stale read
    // (409 SEGMENTATION_STALE); see StaleSaveDialog.
    staleSave: {
      title: '此帧已在服务器上更改',
      body: '打开后它已被更新——例如跟踪运行已完成，或其他人已保存。您未保存的编辑基于旧版本，无法覆盖新版本保存。重新加载此帧以从当前状态继续；您在此帧上未保存的编辑将被丢弃。',
      reload: '重新加载帧',
      keepEditing: '继续编辑',
      leftBehind:
        '您已离开的一帧上的更改被拒绝：该帧在此期间已在服务器上更改，因此该更改未被保存。',
      reloadedSince:
        '由于该帧在服务器上已发生变化，更改被拒绝。该帧现已重新加载，请再次进行更改。',
    },
    propagateToImages: {
      title: '传播到其他图像：{{count}} 条微管',
      description:
        '所选图像将在相同坐标处获得一份副本，并保留其已有内容；同一微管的先前副本会被替换，原件绝不会被替换。仅适用于同一视野且已空间对齐（配准）的图像；应用不会自动对齐。视频的每一帧都会获得副本。此操作无法撤销。',
      empty: '此项目中没有其他图像。',
      chosen: '已选择 {{count}} / {{total}}',
      selectAll: '全选',
      selectNone: '全不选',
      otherSize: '尺寸不同',
      busy: '正在分割',
      segmented: '已分割',
      frames: '{{count}} 帧',
      confirm: '传播到 {{count}} 张图像',
      failed: '传播到其他图像失败',
      partial:
        '{{total}} 张图像中有 {{done}} 张现已包含这些微管。未包含或不完整：{{names}}',
      origin: '保持不变，因为微管来自该图像：{{names}}',
      noChange: '无需更改——所选图像已具有这些形状',
      success: '已传播到 {{count}} 张图像',
    },
    trackOps: {
      propagateSelectedSuccess: '传播到后续帧的微管数：{{count}}',
      propagateSelectedPartial: '已传播 {{done}}/{{total}} 个微管',
      deleteSelectedPartial: '已删除 {{total}} 条中的 {{done}} 条微管',
      propagateSuccess: '微管已传播到 {{count}} 个后续帧',
      propagateFailed: '微管传播失败',
      propagateSelectedFailed: '所选微管传播失败',
      propagateNoChange: '无需更改——后续帧已是此形状',
      propagateSelectedNoChange: '无需更改——后续帧已是这些形状',
      deleteTrackSuccess: '已从 {{count}} 帧中删除轨迹',
      deleteTrackFailed: '删除轨迹失败',
      deleteManyFrameSuccess:
        '已从当前帧删除 {{count}} 条微管；其余轨迹保持不变',
      deleteManyTrackSuccess: '已从视频的所有帧中删除 {{count}} 条微管',
      deleteFrameSuccess: '已从当前帧删除该微管；其余轨迹保持不变',
      deleteFrameFailed: '从当前帧删除该微管失败',
      deleteScopeUnavailable: '视频仍在加载中——请稍后再删除该微管',
    },
    channelPicker: {
      title: '选择要分割的通道',
      description: '该项目包含具有多个通道的视频帧。选择要分割的通道。',
      confirm: '分割',
      titleMerge: '选择要合并并分割的通道',
      descriptionMerge:
        '勾选一个或多个通道。它们会被合并成一幅灰度图像，模型对这幅图像进行分割。导出时仍会在每个通道上分别测量强度。',
    },
    mode: {
      view: '查看和导航',
      edit: '编辑',
      editVertices: '编辑顶点',
      moveShape: '移动形状',
      addPoints: '添加点',
      create: '创建',
      createPolygon: '创建多边形',
      createPolyline: '创建折线',
      slice: '切割',
      delete: '删除',
      deletePolygon: '删除多边形',
      erasePolyline: '橡皮擦',
      assignNeurite: '分配到胞体',
      unknown: '未知',
    },
    modeDescription: {
      view: '导航和选择多边形',
      edit: '移动和修改顶点',
      addPoints: '在顶点之间添加点',
      create: '创建新多边形',
      createPolyline: '单击放置点，双击完成折线',
      slice: '用线分割多边形',
      delete: '移除多边形',
    },
    toolbar: {
      mode: '模式',
      keyboard: '按键: {{key}}',
      requiresSelection: '需要选择多边形',
      requiresPolygonSelection: '需要选择多边形',
      resegment: '重新分割帧',
      resegmentTooltipModel: '模型: {{model}} · {{threshold}}',
      resegmentSuccess: '帧已重新分割',
      resegmentFailed: '重新分割失败',
      resegmentConfirmTitle: '替换现有的多边形？',
      resegmentConfirmDescription:
        '运行模型将覆盖当前的分割结果。该帧上对多边形所做的手动编辑将丢失。',
      select: '选择',
      undoTooltip: '撤销 (Ctrl+Z)',
      eraserRadius: '橡皮擦半径',
      eraserRadiusHint: '橡皮擦半径（图像像素）。也可用 [ 和 ] 调整。',
      undo: '撤销',
      redoTooltip: '重做 (Ctrl+Y)',
      redo: '重做',
      zoomInTooltip: '放大 (+)',
      zoomIn: '放大',
      zoomOutTooltip: '缩小 (-)',
      zoomOut: '缩小',
      resetViewTooltip: '重置视图 (R)',
      resetView: '重置',
      leaveConfirmTitle: '离开前保存更改？',
      leaveConfirmDescription:
        '此帧有未保存的更改。如果不保存就离开，更改将会丢失。',
      saveAndLeave: '保存并离开',
      leaveWithoutSaving: '不保存并离开',
      saveBeforeLeaveFailed:
        '保存失败。您的更改仍在此处 — 请重试，或不保存直接离开。',
      unsavedChanges: '未保存的更改',
      saving: '保存中...',
      save: '保存',
      keyboardShortcuts:
        'V: 查看 • E: 编辑 • M: 移动 • A: 添加 • N: 新建 • S: 切割 • D: 删除',
      nothingToSave: '所有更改已保存',
      sharedAcrossFrames: '已保存并共享到其他帧（{{count}}）',
      sharedElsewhereReload:
        '在另一帧上的保存也更新了此帧。您未保存的修改已保留 — 请重新加载该帧以查看更新。',
    },
    status: {
      polygons: '多边形',
      vertices: '顶点',
      visible: '可见',
      hidden: '隐藏',
      selected: '已选择',
      saved: '已保存',
      unsaved: '未保存',
      noPolygons: '无多边形',
      startCreating: '开始创建多边形',
      polygonList: '多边形列表',
      external: 'External',
      internal: 'Internal',
      polyline: '折线',
    },
    // Object classes of the neurite/soma model. Deliberately NOT under
    // `sperm.part` — different model, different vocabulary.
    partClass: {
      neurite: '神经突',
      soma: '胞体',
    },
    shortcuts: {
      buttonText: '快捷键',
      title: '键盘快捷键',
      dialogTitle: '键盘快捷键',
      footerNote: '这些快捷键在分割编辑器中起作用，让工作更快更便利。',

      // Categories
      categories: {
        modes: '编辑模式',
        actions: '操作',
        view: '视图控制',
        navigation: '导航',
      },

      // Mode shortcuts
      viewMode: '查看模式',
      editVertices: '编辑顶点模式',
      addPoints: '添加点模式',
      moveShape: '移动形状模式',
      createPolygon: '创建新多边形',
      sliceMode: '切割模式',
      deleteMode: '删除模式',
      eraserMode: '橡皮擦（微管）',
      eraserRadius: '橡皮擦半径：减小 / 增大',

      // Action shortcuts
      save: '保存',
      undo: '撤销',
      redo: '重做',
      deleteSelected: '删除选中的多边形',
      finishShape: '完成当前形状',

      // View shortcuts
      zoom: '放大/缩小',
      resetView: '重置视图',
      fitToScreen: '适配屏幕',

      // Navigation shortcuts
      cycleModes: '循环切换模式',
      cycleModesReverse: '循环切换模式（反向）',
      cancel: '取消当前操作',
      showHelp: '显示此帮助',

      // Conditions
      requiresSelection: '需要选择多边形',

      // Legacy keys (kept for backward compatibility)
      v: '查看模式',
      e: '编辑顶点模式',
      a: '添加点模式',
      n: '创建新多边形',
      s: '切割模式',
      d: '删除模式',
      shift: '按住以自动添加点',
      ctrlZ: '撤销',
      ctrlY: '重做',
      delete: '删除选中的多边形',
      esc: '取消当前操作',
      plus: '放大',
      minus: '缩小',
      r: '重置视图',
    },
    tips: {
      header: '提示：',
      edit: {
        createPoint: '点击创建新点',
        holdShift: '按住Shift自动创建点序列',
        closePolygon: '点击第一个点关闭多边形',
      },
      slice: {
        startSlice: '点击开始切割',
        endSlice: '再次点击完成切割',
        cancelSlice: 'Esc取消切割',
      },
      addPoints: {
        hoverLine: '将鼠标悬停在多边形线上',
        clickAdd: '点击向选中的多边形添加点',
        escCancel: 'Esc结束添加模式',
      },
    },
    helpTips: {
      editMode: [
        '点击创建新点',
        '按住Shift自动创建点序列',
        '点击第一个点关闭多边形',
      ],
      slicingMode: ['点击开始切割', '再次点击完成切割', 'Esc取消切割'],
      pointAddingMode: [
        '将鼠标悬停在多边形线上',
        '点击向选中的多边形添加点',
        'Esc退出添加模式',
      ],
    },
    loading: '正在加载分割...',
    noPolygons: '未找到多边形',
    polygonNotFound: '多边形未找到',
    invalidSlice: '无效的切割操作',
    sliceSuccess: '多边形切割成功',
    sliceFailed: '多边形切割失败',
    instructions: {
      slice: {
        selectPolygon: '1. 点击多边形选择要切割的对象',
        placeFirstPoint: '2. 点击放置第一个切割点',
        placeSecondPoint: '3. 点击放置第二个切割点并执行切割',
        cancel: '按ESC取消',
      },
      create: {
        startPolygon: '1. 点击开始创建多边形',
        continuePoints: '2. 继续点击添加更多点（至少需要3个）',
        finishPolygon: '3. 继续添加点或在第一个点附近点击以关闭多边形',
        holdShift: '按住SHIFT自动添加点',
        cancel: '按ESC取消',
      },
      createPolyline: {
        start: '点击放置微管的第一个点',
        finish: '按 Enter 或双击以完成微管',
        holdShift: '按住 SHIFT 自动添加点',
        cancel: '按 ESC 取消',
      },
      addPoints: {
        clickVertex: '点击任意顶点开始添加点',
        clickVertexMt: '点击微管端点以开始延伸',
        addPointsMt: '点击添加点，然后按 Enter 或双击完成',
        addPoints:
          '点击添加点，然后点击另一个顶点完成。直接点击另一个顶点而不添加点，可删除它们之间的所有点。',
        holdShift: '按住SHIFT自动添加点',
        cancel: '按ESC取消',
        joinHint:
          '点击另一条折线的端点即可将它们连接 — 标签必须相同，除非其中一条尚未标注',
      },
      editVertices: {
        selectPolygon: '点击多边形选择要编辑的对象',
        dragVertices: '点击并拖动顶点移动它们',
        addPoints: '按住SHIFT并点击顶点以添加点',
        deleteVertex: '双击顶点删除它',
      },
      moveShape: {
        dragShape: '点击并拖动形状以移动它',
        rigid: '整个形状一起移动 — 顶点之间的相对位置保持不变',
      },
      erasePolyline: {
        dragToErase:
          '在微管上拖动——橡皮擦下的部分被移除；擦过中间会将其一分为二',
        radius: '半径：顶部栏的滑块，或 [ 和 ]',
        escCancels: 'Esc 取消本次擦除',
      },
      deletePolygon: {
        scribbleToDelete:
          '点击或在形状上拖画——松开鼠标时，笔迹触及的所有形状都会被删除',
        escCancelsScribble: '按 Esc 取消笔迹',
      },
      view: {
        selectPolygon: '点击多边形选择它',
        navigation: '拖动平移 • 滚动缩放',
      },
      assignNeurite: {
        pickNeurite: '点击一条神经突以选中它',
        clickSomas: '然后点击它所属的每个胞体',
        clickAgainRemoves: '再次点击已分配的胞体可移除',
      },
      modes: {
        assignNeurite: '分配神经突',
        slice: '切割模式',
        create: '多边形创建模式',
        createPolyline: '创建微管模式',
        addPoints: '点添加模式',
        editVertices: '顶点编辑模式',
        moveShape: '移动模式',
        deletePolygon: '多边形删除模式',
        erasePolyline: '橡皮擦模式',
        view: '查看模式',
      },
      shiftIndicator: '⚡ SHIFT：自动添加点',
    },
  },
  status: {
    segmented: '已分割',
    processing: '处理中',
    queued: '排队中',
    failed: '失败',
    no_segmentation: '未分割',
    disconnected: '与服务器断开连接',
    error: 'ML服务错误',
    ready: '准备分割',
    online: '在线',
    offline: '离线',
    noPolygons: '无多边形',
  },
  queue: {
    title: '分割队列',
    connected: '已连接',
    disconnected: '已断开',
    waiting: '等待中',
    processing: '处理中',
    totalProgress: '总进度',
    images: '图像',
    loadingStats: '加载统计数据...',
    connectingMessage: '连接到服务器... 实时更新即将可用。',
    emptyMessage: '队列中没有图像。上传图像并将其添加到队列进行分割。',
    addingToQueue: '添加到队列...',
    resegmentSelected: '重新分割选中的 ({{count}})',
    segmentSelected: '分割选中的',
    segmentSelectedWithCount: '分割选中的 ({{count}})',
    selectNothingTooltip: '请选择要分割的图像',
    segmentMixed: '分割 {{new}} + 重新分割 {{resegment}} (共 {{total}} 个)',
    segmentTooltip:
      '{{new}} 个新图像将被分割，{{resegment}} 个选中图像将被重新分割',
    cancelSegmentation: '取消分割',
    segmentationCancelled: '已取消 {{count}} 个分割任务',
    segmentationCancelled_other: '已取消 {{count}} 个分割任务',
    cancelFailed: '取消分割失败',
    // Cancel All functionality
    cancelAll: '全部取消',
    cancelAllTooltip: '取消所有 {{count}} 个分割任务',
    confirmCancelAll: '取消所有分割？',
    confirmCancelAllDescription:
      '您即将取消所有项目中的 {{count}} 个分割任务。',
    processingTasks: '{{count}} 个任务正在处理中',
    queuedTasks: '{{count}} 个任务正在排队',
    cancelAllWarning: '此操作无法撤销。已取消的任务需要重新提交。',
    confirmCancelAllButton: '是的，取消 {{count}} 个任务',
    cancellingAllSegmentations: '正在取消所有分割...',
    allSegmentationsCancelled: '成功取消了 {{count}} 个分割',
    affectedProjects: '影响了 {{count}} 个项目',
    cancelAllFailed: '取消分割失败',
    cancelAllError: '取消分割时出错',
    cancelling: '正在取消...',
    processingSlots: '处理槽',
    parallel: '并行',
    users: '用户',
    active: '活跃',
    you: '您',
    yourSlot: '您的槽位：#{{slot}}',
    concurrentUsers: '同时处理：{{users}}',
    availableSlots: '{{count}} 个槽位可用',
    availableSlots_other: '{{count}} 个槽位可用',
    yourPosition: '您的位置',
    estimatedWait: '预计等待',
    allSlotsActive: '所有处理槽均处于活跃状态 – 已达到最大并行处理能力',
    slotAvailable: '处理槽可用！位置 #{{position}}（~{{waitTime}} 分钟等待）',
  },
  toast: {
    error: '发生错误',
    success: '操作成功',
    info: '信息',
    warning: '警告',
    loading: '加载中...',
    failedToUpdate: '更新数据失败。请重试。',
    fillAllFields: '请填写所有字段',
    operationFailed: '操作失败。请重试。',
    unexpectedError: '意外错误',
    somethingWentWrong: '出现了问题。请稍后重试。',
    somethingWentWrongPage: '加载此页面时出现问题。',
    returnToHome: '返回首页',
    operationCompleted: '操作成功完成',
    dataSaved: '数据保存成功',
    dataUpdated: '数据更新成功',
    reconnecting: '正在重新连接服务器...',
    reconnected: '服务器连接已恢复',
    connectionFailed: '恢复服务器连接失败',
    segmentationRequested: '已提交分割请求',
    segmentationCompleted: '图像分割完成',
    segmentationFailed: '分割失败',
    segmentationResultFailed: '获取分割结果失败',
    segmentationStatusFailed: '检查分割状态失败',
    exportCompleted: '导出成功完成！',
    exportFailed: '导出失败。请重试。',
    project: {
      created: '项目创建成功',
      createFailed: '创建项目失败',
      deleted: '项目删除成功',
      deleteFailed: '删除项目失败',
      urlCopied: '项目URL已复制到剪贴板',
      unshared: '项目已从共享中移除',
      notFound: '项目未找到',
      invalidResponse: '服务器响应无效',
      readyForImages: '已准备好接收图片',
      createdAtRootInstead: '项目已在顶层创建',
      moveToFolderFailed: '无法归入当前文件夹 — 请手动移动。',
      selected: '已选择{{count}}张图片',
      selected_other: '已选择{{count}}张图片',
      deleteSelected: '删除选中项',
    },
    profile: {
      consentUpdated: '同意偏好设置更新成功',
      loadFailed: '加载个人资料数据失败',
    },
    upload: {
      failed: '上传后刷新图像失败',
      cancelUpload: '取消上传',
      uploadCancelled: '上传已取消',
      uploadCancelledSuccess: '上传已成功取消',
      redirectingToGallery: '正在重定向到图片库...',
    },
    segmentation: {
      saved: '分割保存成功',
      failed: '分割失败',
      deleted: '多边形已删除',
      deletedCount: '已删除 {{count}} 个对象',
      cannotDeleteVertex: '无法删除顶点 - 多边形至少需要3个点',
      vertexDeleted: '顶点删除成功',
      joinClassMismatch: '这两条折线的标签不同，无法连接',
      started: '分割已开始',
      completed: '分割成功完成',
      completedWithCount: '分割完成！找到 {{count}} 个对象',
      batchStarted: '已开始对 {{count}} 张图像进行分割',
      batchCompleted: '✅ 成功分割 {{count}} 张图像 ({{duration}}秒)',
      batchCompletedWithErrors:
        '⚠️ 批处理完成：{{successful}} 成功，{{failed}} 失败 ({{duration}}秒)',
      noPolygons: '未检测到分割多边形',
      reloadFailed: '加载分割结果失败。请刷新页面。',
      autosaveFailed: '自动保存失败 - 更改可能丢失',
    },
    // Multi-channel canvas actions
    multiChannel: {
      allChannelsFailed: '加载图像通道失败',
      someChannelsFailed: '部分图像通道加载失败',
    },
  },
  project: {
    // Segmentation-model picker, beside the project-type pill.
    changeSegmentationModel: '更改分割模型',
    modelChoiceForType: '此项目类型可用的模型',
    modelOnlyOptionForType: '此项目类型的唯一模型',
    modelUpdated: '分割模型已更新',
    modelUpdateFailed: '无法更改分割模型',
    selected: '已选择{{count}}张图片',
    selected_other: '已选择{{count}}张图片',
    deleteSelected: '删除选中项',
    deleteAnnotations: '删除标注',
    addChannel: '添加通道',
    manageChannels: '管理通道',
    removeChannel: '删除通道',
    removeChannelDescription:
      '从选中的 {{frames}} 帧中删除该通道。逐帧图像将被删除；对于上传后添加的通道，它们是唯一的副本。',
    removeChannelPick: '要删除的通道',
    removeChannelSegSourceWarning:
      '这是分割源。没有它，视频将永远不会被分割，应用中也不会有其他提示。',
    removeChannelTypeToConfirm: '输入 {{channel}} 以确认',
    removeChannelSuccess: '已从 {{frames}} 帧中删除 {{channel}}',
    removeChannelNoop: '选中的帧中没有 {{channel}}',
    removeChannelSegSourceCleared:
      '视频已没有分割源 — 请在再次分割前设置一个。',
    removeChannelFailed: '无法删除通道',
    addChannelSuccess: '已将通道 {{channels}} 添加到 {{frames}} 帧',
    addChannelAlignWarning:
      '{{frames}} 帧中有 {{failed}} 帧对齐失败，仅 {{shifted}} 帧完成配准。通道之间无法相关（缺少共同结构），这些帧已按原位添加。',
    addChannelAlignWarningImplausible:
      '{{frames}} 帧中有 {{failed}} 帧对齐失败，仅 {{shifted}} 帧完成配准。检测到明显的偏移，但偏移过大、不合理，因此已被丢弃，这些帧已按原位添加。请确认所添加的通道与目标视频来自同一视野，且未被裁剪或平移。',
    addChannelAlignWarningShape:
      '{{frames}} 帧中有 {{failed}} 帧对齐失败，仅 {{shifted}} 帧完成配准。所添加的通道与目标帧的像素尺寸不同，无法对齐，这些帧已按原位添加。',
    addChannelFailed: '添加通道失败',
    addChannelDialog: {
      title: '添加通道',
      description:
        '通过上传帧数相同的视频/堆栈，或上传一张应用到每个所选帧的单张图像，为所选帧添加额外通道。',
      selectionSummary: '已选择 {{videos}} 个视频中的 {{frames}} 帧。',
      sourceLabel: '源文件（视频 / 堆栈 / 图像）',
      dropPrompt: '将文件拖放到此处，或点击选择',
      dropInvalidType: '不支持的文件类型。',
      dropTooManyFiles: '一次只能添加一个文件。',
      removeFile: '移除文件',
      imageHint: '单张图像 → 应用到每个所选帧。',
      videoHint: '视频/堆栈 → 必须正好有 {{frames}} 帧，且属于同一个视频。',
      nameLabel: '通道名称',
      namePlaceholder: '例如 GFP',
      alignLabel: '对齐到分割通道',
      alignHint: '相位相关配准，用于校正轻微的载物台漂移。',
      multiVideoError:
        '视频/堆栈只能添加到单个视频的帧。请选择同一视频的帧，或上传单张图像。',
      uploading: '上传中… {{percent}}%',
      adding: '添加中…',
      confirm: '添加通道',
    },
    annotationsDeleted: '已删除 {{count}} 张图像的标注',
    annotationsDeleteFailed: '删除 {{count}} 张图像的标注失败',
    deleteAnnotationsDialog: {
      title: '删除标注？',
      description:
        '这将删除 {{count}} 张所选图像的分割标注。图像会保留，但其分割结果将被移除。此操作无法撤销。',
    },
    imagesDeleted: '已删除 {{count}} 张图片',
    imagesDeleted_other: '已删除 {{count}} 张图片',
  },
  export: {
    lostJob: '服务器已不再知道此导出：它很可能因重启而中断。',
    lostJobRestarted:
      '服务器在此导出等待视频跟踪时重启；已使用相同设置重新开始导出。',
    startAgain: '重新开始',
    // Neurite-only metric controls.
    neuriteMetrics: {
      title: '神经突指标',
      description:
        '将每条神经突归属到一个胞体，并导出带发育阶段的按细胞表格，另附 Intensity 表，给出胞体和神经突在每个通道上的强度。',
      classify: '过滤非神经元胞体',
      classifyHint:
        '经微调的分类器会剔除生长锥和细胞碎片。被剔除的对象仍保留在表中，soma_neuronal = 0。',
      classifyOffWarning:
        '不启用过滤时，终止于本细胞生长锥的神经突看起来像是两个细胞之间的连接。连接数会被高估，且每段长度的一半会记到错误的对象上。',
    },
    mtKymographs: {
      title: '微管图速度分析',
      description: '在每个微管的微管图上检测移动粒子并导出其速度。',
      enable: '包含微管图分析',
      velocityMetrics: '速度指标 (CSV)',
      segmentedImages: '分割的微管图图像 (PNG)',
      modeKymograph: '微管图（空间 × 时间）',
      modeProfiles: '强度剖面（逐图像）',
      singleFrameHint: '单帧图像 — 微管图需要时间序列，因此仅导出强度剖面。',
      profilesHint:
        '为每一帧导出一张强度随位置变化的 matplotlib 图，并附带强度 CSV。',
      lineWidthLabel: '线宽 (px)',
      lineWidthHelp:
        '沿每条微管采样的线宽，垂直于微管方向测量。设为 1 时仅采样单个像素。对微管图和强度剖面同样生效。',
      lineReduceLabel: '沿线宽方向',
      lineReduceHelp:
        '线宽方向上的像素如何合并为一个值。平均值与 ImageJ 一致；最大值更亮，但会被个别过亮像素影响。',
      lineReduceMean: '平均值',
      lineReduceMax: '最大值',
      minIntensityLabel: '轨迹最低强度',
      minIntensityHelp:
        '丢弃高出自身背景不足该原始强度单位数的轨迹。绝对值，不受图像缩放影响，但不可跨通道比较。留空则保留全部。仅适用于自动检测到的轨迹：已保存的时空图编辑按保存时的样子导出。',
      trackedSelectionNotice:
        '对于已跟踪的视频，选择只决定导出哪些视频；其时空图始终使用全部帧。部分选择：{{videos}}。',
    },
    mt: {
      sectionTitle: '微管指标',
      sectionDescription:
        '从原始 ND2/TIFF 文件计算每条微管的长度、面积及每通道强度。使用扩张 MT 掩码外的中位数进行背景校正。',
      intensityNote:
        '每通道信号强度——包括总和（积分）强度——始终会为每个通道计算并写入指标表格，无需进行任何选择。',
      wideNote:
        '在 metrics.csv 中每个通道各占一行（见 “channel” 列）。配套的 metrics_wide.csv（也是 metrics.xlsx 中的一个额外工作表）把同一根微管的所有通道放在同一行上，每个通道一组列。',
      thicknessLabel: '微管厚度 (px)',
      thicknessHelp:
        '沿每条多边折线采样的带宽。100× 宽场下典型微管直径约为 5 px。',
      marginLabel: '背景余量 (× 厚度)',
      marginHelp:
        '将距任意 MT 此半径范围内的像素 (厚度 × 倍率) 排除出背景。越大越保守。',
    },
    advancedExport: '高级导出',
    advancedOptions: '高级导出选项',
    configureSettings: '配置您的导出设置以创建全面的数据包',
    general: '常规',
    visualization: '可视化',
    exportContents: '导出内容',
    selectContent: '选择要包含在导出中的内容类型',
    includeOriginal: '包含原始图像',
    includeVisualizations: '包含带编号多边形的可视化',
    includeDocumentation: '包含文档和元数据',
    selectedImages: '已选择图像',
    imagesSelected: '已选择 {{count}} 张图像，共 {{total}} 张',
    selectAll: '全选',
    allSelected: '已选择所有 {{count}} 张图像',
    selectAllProject: '选择所有 {{count}} 张图像',
    selectNone: '全不选',
    imageSelection: '图像选择',
    chooseImages: '选择要包含在导出中的图像',
    searchImages: '搜索图像...',
    sortBy: '排序方式',
    sortOptions: {
      date: '日期',
      name: '名称',
      status: '状态',
    },
    showingImages: '显示 {{start}}-{{end}}，共 {{total}}',
    noImagesFound: '未找到图像',
    qualitySettings: '质量设置',
    imageQuality: '图像质量',
    compressionLevel: '压缩级别',
    outputResolution: '输出分辨率',
    colorSettings: '颜色设置',
    backgroundColor: '背景色',
    strokeColor: '描边颜色',
    strokeWidth: '描边宽度',
    fontSize: '字体大小',
    showNumbers: '显示多边形编号',
    showLabels: '显示标签',
    scaleConversion: '比例转换',
    pixelToMicrometerScale: '像素大小',
    scaleDescription: '指定一个像素代表多少微米来转换测量值',
    scaleMicrotubuleHint:
      '对于微管视频，每个视频使用其自身文件中记录的像素大小，此处的值仅用于没有该信息的视频。在此手动输入的值将在指标表中替换所有视频的像素大小；kymograph 仍使用各视频自身的像素大小。',
    scalePlaceholder: '例如 0.5 (1像素 = 0.5µm)',
    scaleUnit: 'µm/像素',
    scaleWarning: '注意：比例值高于1 µm/像素表示非常低的放大倍率。请验证。',
    outputSettings: '输出设置',
    exportFormatsLabel: '导出格式',
    exportFormats: {
      yolo: 'YOLO格式',
      excel: 'Excel格式',
      json: 'JSON格式',
    },
    // Progress panel specific
    title: '导出进度',
    readyToDownload: '导出准备就绪，可下载',
    fallbackMode: '轮询模式',
    fallbackMessage: '由于连接问题，使用轮询进行进度更新',
    exportToZip: '导出为ZIP存档',
    generateExcel: '生成Excel指标',
    includeCocoFormat: '包含COCO格式注释',
    includeJsonMetadata: '包含JSON元数据',
    microtubuleAnnotationsNote:
      '微管项目将注释导出为 ImageJ RoiSet + CVAT 1.1（始终包含），每个都带有微管蛋白类型类别。微管不使用 COCO/YOLO/JSON。',
    preparing: '准备导出中...',
    processing: '处理 {{current}} / {{total}}',
    processingExport: '处理中...',
    packaging: '创建包中...',
    completed: '导出完成',
    downloading: '下载中...',
    cancelling: '取消中...',
    cancelled: '导出已取消',
    cancelExport: '取消导出',
    connected: '已连接',
    disconnected: '已断开',
    reconnecting: '重新连接中...',
    startExport: '开始导出',
    cancel: '取消',
    download: '下载',
    retry: '重试',
    close: '关闭',
    exportError: '导出失败',
    exportFailed: '导出失败',
    exportComplete: '导出完成',
    metricsExportComplete: '指标导出完成',
    connectionError: '导出过程中连接丢失',
    serverError: '服务器错误发生',
    invalidSelection: '请至少选择一张图像',
    noData: '没有可用于导出的数据',
    segmentationData: '分割数据',
    spermMetrics: '精子指标',
    cocoFormat: 'COCO格式',
    cocoFormatTitle: 'COCO格式导出',
    downloadJson: '下载JSON',
    formatsTab: '格式',
  },
  imageDeleted: '图像删除成功',
  deleteImageFailed: '删除图像失败',
  deleteImageError: '删除图像时出错',
  imageAlreadyProcessing: '图像正在处理中',
  processImageFailed: '图像处理失败',
  exportDialog: {
    title: '导出选项',
    includeMetadata: '包含元数据',
    includeSegmentation: '包含分割',
    includeObjectMetrics: '包含对象指标',
    exportMetricsOnly: '仅导出指标(XLSX)',
    selectImages: '选择要导出的图像',
    selectAll: '全选',
    selectNone: '全不选',
    noImagesAvailable: '无可用图像',
  },
  docs: {
    // 页眉
    badge: '文档',
    title: 'SpheroSeg 文档',
    subtitle: '涵盖全部七种项目类型的完整说明 — 支持搜索',
    backTo: '返回{{page}}',

    // 搜索
    search: {
      placeholder: '搜索文档…',
      hint: '按 / 键开始搜索。匹配的章节会被筛选并高亮显示。',
      results: '匹配章节：{{count}} 个',
      noResults: '没有找到匹配内容',
      noResultsHint:
        '请尝试更短的关键词，或使用「通道」「时空图」「导出」「阈值」等词。',
      clear: '清除搜索',
    },

    // 导航
    navigation: '导航',
    nav: {
      introduction: '简介',
      gettingStarted: '快速上手',
      projectTypes: '项目类型',
      uploadingImages: '上传数据',
      videosChannels: '视频与通道',
      modelSelection: '模型',
      segmentationProcess: '分割流程',
      segmentationEditor: '编辑器',
      kymographs: '时空图编辑器',
      exportFeatures: '导出',
      automatedEssays: '自动化实验',
      segmenter: 'Segmenter',
      sharedProjects: '共享',
      publicApi: '公共 API',
      troubleshooting: '疑难解答',
    },

    // 简介
    introduction: {
      title: '简介',
      whatIs: 'SpheroSeg 是什么？',
      description:
        'SpheroSeg 是一个借助人工智能对显微图像与延时视频进行分割与测量的平台。它提供七种项目类型，背后是十三个分割模型，并配有多边形与折线编辑器、跨帧微管追踪以及批量导出流程。',
      developedBy:
        '该平台由捷克布拉格捷克理工大学核科学与物理工程学院博士研究生、捷克科学院信息理论与自动化研究所（ÚTIA）研究员 Ing. Michal Průšek 开发，指导教师为 Adam Novozámský 博士和 Filip Šroubek 教授，并与布拉格化工大学生物化学与微生物学研究所的研究人员合作完成。',
      addresses:
        '项目起源于显微图像中球体边界难以准确勾勒这一难题，如今已扩展到解体球体、划痕愈合实验、精子形态、微管延时序列、微胶囊与培养神经元 — 每一类都有各自的模型、测量指标与导出格式。',
    },

    // 快速上手
    gettingStarted: {
      title: '快速上手',
      accountCreation: '创建账号',
      accountDescription:
        '注册是开放的，无需等待审核。账号会把您的项目、图像与结果集中保存在一处。',
      accountSteps: {
        step1: '打开注册页面',
        step2: '填写电子邮箱并设置密码',
        step3: '在个人资料中补充姓名与所属机构',
        step4:
          '通过页眉中个人资料旁的语言图标切换界面语言（也可在「设置」中与主题一起设置）— 分割模型在每个项目中单独设置',
      },
      firstProject: '创建第一个项目',
      projectDescription:
        '项目保存图像以及由其生成的分割结果。项目类型决定了可用的模型、编辑器显示的内容以及结果的导出方式，因此请慎重选择。之后要找到某个项目，只需在项目库上方的搜索框中输入其名称：它会同时搜索所有文件夹，且不区分大小写和重音符号。',
      projectSteps: {
        step1: '在仪表板中点击「新建项目」',
        step2: '填写名称，并可选填描述',
        step3:
          '选择与样本相符的项目类型——此项必选，且没有预设值（参见下方「项目类型」）',
        step4: '点击「创建项目」，然后上传数据',
      },
    },

    // 项目类型
    projectTypes: {
      title: '项目类型',
      description:
        '每个项目在创建时都要选定类型。它不只是一个标签：它决定了可用的模型、生成的几何形状、编辑器显示的面板，以及导出时得到的文件。',
      types: {
        spheroid: {
          name: '球体（标准）',
          bestFor:
            '适用于：明场或相差显微镜下的细胞球体。唯一可以在多个模型之间选择的类型，共有五个。',
          output: '输出：带可选孔洞的闭合多边形。',
        },
        spheroidInvasive: {
          name: '解体球体',
          bestFor:
            '适用于：向基质中扩散的球体。核心指标是核心外占比（Index B）；以致密核心为基准的解体指数与其一同导出。',
          output:
            '输出：闭合多边形；致密核心作为独立类别被预测，并以绿色绘制。',
        },
        wound: {
          name: '划痕愈合',
          bestFor:
            '适用于：划痕实验的延时序列。会在整个序列上额外给出愈合曲线。',
          output:
            '输出：覆盖创面的闭合多边形，以及记录创面面积随时间变化的工作表与图表。',
        },
        sperm: {
          name: '精子',
          bestFor:
            '适用于：精子形态分析，按细胞的各部分测量 — 默认模型为头部、中段与尾部，两部分模型则只有头部与尾部。',
          output:
            '输出：带部位类别与实例标识的开放折线，分别以绿色、橙色与青色表示。',
        },
        microtubules: {
          name: '微管',
          bestFor:
            '适用于：IRM 微管延时序列，支持跨帧追踪、按通道计算强度以及时空图分析。',
          output:
            '输出：带稳定轨迹标识的开放折线；导出为 ImageJ ROI 与 CVAT，而非 COCO 或 YOLO。',
        },
        microcapsule: {
          name: '微胶囊',
          bestFor: '适用于：明场下的圆形微胶囊，包括彼此接触的胶囊。',
          output:
            '输出：每个胶囊一个闭合多边形。被图像边缘截断的胶囊不计入测量结果。',
        },
        neurite: {
          name: '神经突与胞体',
          bestFor:
            '适用于：荧光显微镜下的培养神经元。有两个模型：默认模型只读取微管蛋白通道；经典模型对您勾选的通道合并后的图像进行分割，适用于只有把多个通道合在一起才能看清细胞的图像。要回答的问题是细胞中有多少属于胞体、多少属于突起。',
          output:
            '输出：两类闭合多边形——胞体（soma）与神经突（neurite），分别以品红色和青色绘制。导出会测量每个细胞，并测量胞体和神经突在每个通道上的强度。',
        },
      },
      note: '请在上传数据前先选定类型。',
      noteText:
        '模型的兼容性取决于项目类型，因此事后更改类型意味着已有结果无法再用生成它们的模型重新计算。',
    },

    // 上传数据
    uploadImages: {
      title: '上传数据',
      description:
        '平台既接受单张图像，也接受延时数据。视频、ND2 或多页 TIFF 会成为一个容器，其中每一帧对应一条记录。',
      formats: '支持的格式与大小限制',
      formatsTable: {
        kind: '类别',
        extensions: '格式',
        limit: '最大尺寸',
        imagesLabel: '单张图像',
        imagesLimit: '每个文件 20 MB',
        videosLabel: '视频与图像堆栈',
        videosLimit: '每个文件 100 GB',
      },
      methods: '上传方式',
      methodsDescription: '三种等效的方式：',
      methodsList: {
        dragDrop: '把文件拖放到上传区域',
        browse: '点击上传区域并在对话框中选择文件',
        batch: '直接拖入整个文件夹 — 会递归遍历，单批最多 10 000 个文件',
        autoSegment: '勾选「上传后自动分割」，文件一到即进入队列',
      },
      tiffNote: 'TIFF 两种情况都有可能。',
      tiffNoteText:
        '当 TIFF 超过 20 MB，或确实包含多页时，会按图像堆栈处理 — 系统会检查文件头，因此即使是体积很小的多通道 TIFF 也能被正确处理。唯一的例外是单页彩色（RGB）TIFF：它是一张照片，无论大小都仍按普通图像处理，上限为 512 MB。',
      note: '为获得最佳效果：',
      noteText:
        '请确保目标与背景之间有良好的对比度；若希望以微米为单位得到测量值，还需保证文件自带像素标定。上传视频是一次长请求 — 传输与逐帧提取同时进行，因此较大的 ND2 文件需要一些时间。',
    },

    // 视频与通道
    videosChannels: {
      title: '视频、帧与通道',
      description:
        '延时数据与多通道数据有专门的处理方式：一条容器记录代表整段采集，每一帧对应一条记录，通道列表则由您在编辑器中控制。',
      containers: '容器与帧',
      containerFacts: {
        frames:
          '一次上传会生成一个容器加每帧一条记录；界面中帧号从 1 开始计数。时空图编辑器同样从 1 开始计数帧，与视频编辑器的帧计数器一致，而时空图导出中的 start_frame 和 end_frame 列是从 0 开始的帧索引；删除一帧会使编辑器中其后各帧的编号前移，但这些索引不变。',
        hidden: '容器本身不会出现在图库中，也从不参与分割 — 只有帧才会。',
        positions: '在多个载物台位置采集的 ND2 会按位置拆分为多个项目条目。',
        calibration:
          '若文件中含有像素尺寸与帧间隔，系统会读取并用于自动换算测量值。',
      },
      channels: '通道',
      channelsDescription:
        '每个通道在每一帧都单独存为一幅图像。其中只能有一个通道作为分割源，也就是模型读取的通道。',
      channelControls: {
        visibility: '复选框决定该通道是否参与叠加显示',
        color: '颜色方块设定它在叠加图中的色调',
        rename: '双击名称即可重命名',
        opacity: '滑块可将不透明度设为 0 至 100 %',
        source: '分割源以「● src」标记',
      },
      sourceNote: '请检查分割源。',
      sourceNoteText:
        '若没有可识别的通道名称，系统不会标记任何分割源，而是使用第一个通道。对微管来说这很关键：该模型只适用于 IRM，指向荧光通道会得到看似可信、底下却空无一物的折线。',
      windowLevel: '显示 16 位数据',
      windowLevelDescription:
        '高位深图像需通过「最小值」「最大值」滑块映射后显示，另有「亮度」与「对比度」。滑块上方的直方图与滑块共用同一坐标轴，显示当前通道的数据并标出窗口；「自动」会像 ImageJ 的“自动”一样按当前帧设置最小值和最大值，每多点击一次会饱和更多像素。窗宽窗位按通道分别设置，并不共用：某个通道首次显示时会自动适配其自身数据，之后保留您设定的上下限，仅在出现更亮的帧时扩展范围。最小值、最大值、亮度和对比度会按图像（一个视频算作一张图像）为您的账户记住，无需保存：图像会按您上次离开时的样子打开，刷新页面或换一台电脑也是如此。您从未调整过的通道会继续自动适配，「重置」会让该图像恢复为自动适配。通道颜色与不透明度同样会被记住。「显示」卡片顶部的「平滑图像」开关在放大时混合相邻像素；关闭后，图像的每个像素显示为边缘清晰的方块。该开关会保存在此浏览器中，「重置」不会改变它。',
      navigation: '在帧之间移动',
      keys: {
        step: '上一帧 / 下一帧',
        play: '播放或暂停 — 固定 10 帧每秒，播放到最后一帧即停止',
      },
      mtExtras: '微管项目的额外功能',
      mtExtrasList: {
        registration:
          '上传时配准通道：以整像素平移将每个通道对齐到第一个通道，因此不会产生任何插值。',
        addChannel:
          '添加通道：事后为选中的帧追加一个通道，既可以把一幅图像印到所有帧上，也可以用视频逐帧配对。',
        tracking:
          '所有帧处理完毕后会自动进行跨帧追踪，让每条纤维获得稳定的身份与颜色。在此之前，从项目页面分割的每一帧会结合前后两帧的曲线再解码一次，使同一条纤维在各帧中的划分保持一致；您编辑过或在编辑器中重新分割的帧保持不变。',
        kymographs:
          '一旦视频有了已跟踪的微管，项目页面就会提供“时空图”视图，视频编辑器会提供打开时空图编辑器的“时空图”按钮。',
        flatField:
          '不均匀照明（平场校正），上传时询问：将 .nd2 或 .tif 拖入微管项目后，应用会询问是否校正。选择“是”需要为每个荧光通道提供一张对焦在玻璃面上的荧光溶液图像，使用相同的物镜、激光、TIRF 角度和放大倍率，以及相同的相机芯片区域（若两个文件均为 .nd2，也可使用更大的区域：一张全芯片图像即适用于任何裁剪区域）。随后图像本身会被一次性永久校正，使位于角落的微管的外观和测得亮度明显更接近位于中心的同一根微管（未校正时，角落的读数最多暗约 40%），编辑器、分割、时空图和导出都使用校正后的图像。原始数据按采集时的样子保留。之所以需要溶液图像，是因为原始 TIRF 帧看起来照明均匀：每个像素约 90% 是相机偏置，不均匀性只体现在其上方的少量计数中。没有参考图像时不做任何校正；IRM、添加的通道、静态图像以及以 .mp4 或 .avi 上传的视频（编码帧，而非相机计数）从不校正。其他激光谱线的参考图像、太暗而无法得到可靠分布的、使用其他相机、放大倍率或芯片区域拍摄的、含气泡或腔室边缘的、或过饱和的参考图像都不会使用，上传卡片会说明原因。',
      },
    },

    // 模型
    modelSelection: {
      title: '模型',
      description:
        '共十三个模型，每个都与其所针对的项目类型绑定。选择框只列出兼容的模型：标准球体项目可在五个模型中挑选，精子项目以及神经突与胞体项目各可在两个模型中挑选，其他类型都各自对应唯一一个模型。',
      spheroidModels: '球体模型 — 可自行选择',
      specialisedModels: '专用模型 — 各自绑定一种项目类型',
      models: {
        hrnet: {
          name: 'HRNet（均衡）',
          inferenceTime: '每幅约 0.20 秒',
          bestFor: '适用于：边界与速度同样重要时的均衡起点。',
          description:
            '在整个网络中始终保留一条高分辨率分支，而不是先编码再解码，因而能保留边界细节。',
        },
        cbam: {
          name: 'CBAM-ResUNet（精确）',
          inferenceTime: '每幅约 0.38 秒',
          bestFor: '最适合：论文插图与困难边界，代价约为 HRNet 的两倍。',
          description:
            '带通道注意力与空间注意力的残差 U-Net，每一层级都有 — 五个模型中边界最精确的一个。',
        },
        unet: {
          name: 'UNet（最快）',
          inferenceTime: '每幅约 0.18 秒',
          bestFor: '最适合：大批量处理，吞吐量比最后一点精度更重要时。',
          description: '在 SpheroHQ 数据集上训练、面向吞吐量优化的普通 U-Net。',
        },
        segformer: {
          name: 'SegFormer',
          inferenceTime: '每幅约 0.20 秒',
          bestFor: '最适合：在明场球体上取得的最高实测精度 — 93 % IoU。',
          description:
            '基于 Transformer（SegFormer-B0）：分层编码器搭配轻量的全 MLP 解码器。',
        },
        mamba: {
          name: 'Mamba-UNet',
          inferenceTime: '每幅约 0.24 秒',
          bestFor:
            '最适合：与训练数据差异较大的图像 — 其他实验室、未知光路、经药物处理或形态异常的样本。',
          description:
            '带双向状态空间瓶颈层的 U-Net，专为分布外场景的稳健性而选。',
        },
        disintegration: {
          name: '球体解体',
          inferenceTime: '每幅约 0.70 秒 · 没有阈值——判定由 argmax 决定',
          bestFor: '用于：解体球体项目。',
          description:
            '采用 EfficientNet-B5 编码器的 UNet++，预测三个类别 — 背景、外围晕圈与致密核心。核心是直接预测而非推断得出，这正是核心外占比与解体指数得以可信的原因。若已知图像的像素尺寸（来自文件或项目标题栏）且在 0.64 至 2.56 µm/px 之间，图像会先重采样到模型验证时使用的 1.28 µm/px，轮廓再映射回您的图像。',
        },
        wound: {
          name: '划痕愈合',
          inferenceTime: '每幅约 0.03 秒',
          bestFor: '用于：划痕愈合项目。',
          description:
            '采用 MiT-B5 编码器的 U-Net，用于创面二值分割，在外部测试集上达到 90 % IoU。它在内部以 256×256 处理再放大，这既解释了它的速度，也说明了为什么细小的边缘细节会被平滑掉。',
        },
        sperm: {
          name: '精子形态',
          inferenceTime: '每幅约 0.30 秒',
          bestFor:
            '用于：精子项目，为默认模型。每个细胞测量三部分 — 头部、中段与尾部。',
          description:
            '多类别实例分割，通过骨架提取而非阈值化色块，直接把头部、中段与尾部输出为折线。',
        },
        spermTwoPart: {
          name: '精子形态（头部 + 尾部）',
          inferenceTime: '每幅约 0.30 秒 — 处理流程与精子形态模型相同',
          bestFor:
            '用于：精子项目，需手动选择以替代默认模型。适合仅按头部与尾部标注和测量、不单独划分中段的样本。',
          description:
            '与精子形态模型架构相同，并在其基础上用仅标注头部与尾部的精子微调而成。每个细胞输出两条折线 — 头部（此处涵盖整个螺旋段）与尾部相接 — 因此头尾分界是模型学到的，而不是把中段并入相邻部分得到的。',
        },
        microtubule: {
          name: '微管（V16）',
          inferenceTime: '每帧约 0.6–2.5 秒 · 阈值固定为 0.995，用户不可更改',
          bestFor: '用于：微管项目。仅限 IRM 图像。',
          description:
            '先由 nnU-Net ResEnc-M 网络预测纤维前景，再由受曲率约束的实例分离器将其拆分为一条条中心线，并在严格的曲率上限下解算每一处交叉。全部使用合成图像训练。运行时间随纤维数量增长，而不仅仅取决于图像尺寸。',
        },
        microcapsule: {
          name: '微胶囊',
          inferenceTime: '每幅约 0.30 秒',
          bestFor: '用于：微胶囊项目。',
          description:
            '由 Meta SAM 3 蒸馏而来的紧凑型 U-Net，并用分水岭算法分开彼此接触的胶囊。被图像边缘截断的胶囊会被标记并排除在测量之外。',
        },
        neuriteSoma: {
          name: '神经突 / 胞体',
          inferenceTime:
            '2048 × 2048 画面约 12 秒 · 没有阈值——判定由 argmax 决定',
          bestFor: '用于：神经突与胞体项目。仅限荧光图像的微管蛋白通道。',
          description:
            'nnU-Net v2 ResEnc-M 的三折集成，在 logit 空间取平均，推理时使用镜像增强，并对神经突类别加入 clDice 拓扑项，使细突起保持连通而不断成碎点。留出数据上的 Dice 为神经突 0.832、胞体 0.915。训练数据是约 0.180 µm/px 的 Leica 共聚焦图像——像素尺寸减半时，胞体常被切成两块，因此请先验证胞体计数。',
        },
        neuriteSomaMerged: {
          name: '神经突 / 胞体（合并通道）',
          inferenceTime: '1024 × 1024 画面约 2.6 秒 · 没有阈值——由 argmax 决定',
          bestFor:
            '用于：神经突与胞体项目，当您选择它时。适用于把多个通道合在一起才能看清细胞、且染色足够强的荧光图像。',
          description:
            '由四折 nnU-Net v2 ResEnc-M 组成的集成，在 logit 空间取平均，并在推理时使用镜像增强。分割前勾选一个或多个通道；每个通道按自身背景噪声归一化，再逐像素取最大值合并成一幅灰度图像，网络看到的就是这幅图像。训练数据为来自四个孔的 15 幅人工校正图像，约 0.18 µm/px。每个孔都被留出一次：Dice 神经突 0.843 / 胞体 0.879。这是单折的分数；对完整集成已没有留出图像可供测量。染色较弱时只能找到部分神经突，且常常找不到胞体，因此请在编辑器中检查这类图像。它还会把标注者可能略过的大而杂乱的细胞体标为胞体。',
        },
      },
      howToSelect: '如何选择模型',
      selectionSteps: {
        step1: '打开项目 — 模型就在顶部，紧邻项目类型的右侧',
        step2: '选择器只提供该项目类型可运行的模型，并默认选中最准确的一个',
        step3: '选择图像后点击分割；使用的是该项目的模型',
        step4:
          '检测阈值按模型固定，其中两个模型根本没有阈值（由 argmax 判定）— 单次运行无需调整',
        step5: '若是多通道视频，请指定模型应读取哪个通道',
        step6: '只有项目所有者可以更改模型；协作者使用所有者的选择进行分割',
      },
      thresholdNote: '检测阈值按模型固定。',
      thresholdNoteText:
        '界面中没有阈值控件：每个使用阈值的模型都采用其验证时确定的阈值（微管模型为 0.995），而有两个模型（球体解体、神经突 / 胞体）完全没有阈值：它们由 argmax 判定。经典神经突模型同样没有可调项：它根据每幅图像自身的噪声确定阈值。调低阈值并不会找出更多真实对象，只会找出更多证据薄弱的结果；而在非 IRM 通道上，无论怎样设置，微管模型的输出都与图像内容无关。若检出偏少，请检查输入通道。',
      tip: '提示：',
      tipText:
        '先用默认模型。当边界比速度更重要时改用 CBAM-ResUNet；当您的图像不像任何人的训练数据时改用 Mamba-UNet。',
    },

    // 分割流程
    segmentationProcess: {
      title: '分割流程',
      description:
        '分割在后台的队列中运行，因此批量处理期间您可以继续工作，进度会实时显示。',
      queueBased: '基于队列的处理',
      queueDescription: '队列是为大批量任务设计的：',
      queueFeatures: {
        realTime:
          '实时状态：进度通过 WebSocket 推送，并有 HTTP 轮询兜底，连接中断也不会让任务卡住',
        batch: '批量处理：一次最多提交 10 000 幅图像',
        priority:
          '公平调度：刚被服务过的用户会被排到后面，避免一段长视频独占 GPU',
        recovery: '故障恢复：中断的任务会重试而不是丢失，并给出具体错误',
      },
      workflow: '操作流程',
      workflowSteps: {
        step1: '把图像或视频上传到项目中',
        step2: '选中要处理的图像；不选则处理全部',
        step3: '点击分割 — 使用的是该项目的模型，无需再选',
        step4: '若是多通道视频，指定模型读取的通道',
        step5: '通过状态指示查看进度',
        step6: '在编辑器中打开任意图像，检查并修正结果',
      },
      polygonTypes: '模型输出的内容',
      polygonDescription: '根据模型不同，有两类几何形状：',
      polygonTypesList: {
        external: '外部多边形：目标的轮廓 — 球体、创面、胶囊',
        internal: '内部多边形：目标内部的孔洞，会从其面积中扣除',
        polyline: '折线：只有长度而没有面积的开放路径，由微管与精子模型生成',
      },
      processingNote: '处理时间因模型而异：',
      processingTimes:
        '创面模型每幅约 0.03 秒，球体模型约 0.2–0.4 秒，而微管模型每帧约 0.6–2.5 秒 — 因为把纤维一根根分离开才是耗时的部分。',
    },

    // 编辑器
    segmentationEditor: {
      title: '分割编辑器',
      description:
        '在这里检查并修正结果。多种编辑模式（部分仅用于对应的项目类型）、完整的键盘操作，以及随项目类型变化的面板。',
      editingModes: '编辑模式',
      modes: {
        view: {
          title: '浏览（V）',
          description:
            '选择、平移与缩放。点击某个形状会将其选中并切换到顶点编辑。',
        },
        editVertices: {
          title: '编辑顶点（E）',
          description:
            '拖动顶点以微调边界。右键点击顶点可将其删除。需要先选中一个形状。',
        },
        addPoints: {
          title: '添加点（A）',
          description:
            '插入顶点、从较近的一端延长折线，或将两条折线首尾相接。需要先选中一个形状。',
        },
        createPolygon: {
          title: '新建多边形（N）',
          description:
            '逐点点出一个闭合形状；点击起点附近即可闭合。至少需要三个点。',
        },
        createPolyline: {
          title: '新建折线（P）',
          description:
            '为微管或精子的某一部位点出一条开放路径。按回车键或双击结束。',
        },
        sliceMode: {
          title: '切分（S）',
          description:
            '用两次点击确定的直线切开形状。对闭合多边形与折线均有效。较大的一半保留为原形状（若有轨迹则一并保留）；两半都保留其轮廓或孔洞属性、类别和类型标签。',
        },
        erasePolyline: {
          title: '橡皮擦 (X)',
          description:
            '仅限微管项目。在微管上拖动：橡皮擦下的部分在绘制时即被移除；擦过一根微管的中间会将其一分为二——无需先选择。半径（图像像素）可用顶部栏的滑块或 [ 和 ] 设置。最长的一段保留该微管的轨迹、名称和颜色；其余各段成为本帧中的新微管。所有段都保留其类型标签。被完全擦除的已跟踪微管只从本帧移除（在服务器上执行），且无法撤销。若视频的分割源是以单张图像应用到各帧的方式添加的通道，保存时还会将本帧复制到该图像覆盖的其他帧，因此擦除也会作用于这些帧。Esc 取消本次擦除；一次擦除的其余改动为一个撤销步骤。',
        },
        deletePolygon: {
          title: '删除多边形（D）',
          description:
            '点击或在形状上拖画：笔迹触及的所有形状会变淡，并在松开鼠标按钮时被删除。按 Esc 取消笔迹。撤销可恢复没有轨迹的形状。有轨迹的微管会在服务器上删除且无法撤销，因此会先统一询问一次是从当前帧删除还是从整个视频删除。该模式会保持激活。',
        },
      },
      keyFeatures: '编辑器提供的功能',
      features: {
        undoRedo:
          '对形状的几何与属性支持撤销与重做。历史记录按帧独立保存，切换图像时会重置。',
        saving:
          '保存需要明确操作：点击保存按钮或按 Ctrl+S。带着未保存的编辑通过面包屑导航、“时空图”按钮或“显示时空图”离开时，会询问是否先保存。',
        zoomPan:
          '以鼠标指针为中心缩放、拖动平移，并可用 R 或 0 让图像适应窗口。轮廓、顶点及其高亮在缩放 0.7× 及以上时保持相同的屏幕大小；缩得更小时轮廓会变细，以免遮住缩小显示的大图。在任意缩放级别下，都可以平移图像，直到其任一边缘到达视图中心。',
        polygonManagement: '形状列表支持多选、显示与隐藏、重命名与删除。',
        keyboardShortcuts: '完整的键盘操作 — 按 H 或 ? 可查看应用内列表。',
        realTimeFeedback:
          '画布上显示当前模式的操作提示，并实时统计形状与顶点数量。',
      },
      shortcuts: '键盘快捷键',
      shortcutCategories: {
        modes: '模式',
        actions: '操作',
        view: '视图',
      },
      shortcutsList: {
        v: '浏览模式',
        e: '编辑顶点',
        a: '添加点',
        n: '新建多边形',
        p: '新建折线',
        s: '切分',
        d: '删除多边形',
        x: '橡皮擦（微管项目）',
        brackets: '橡皮擦半径减小 / 增大',
        tab: '在各模式间切换',
        ctrlZ: '撤销',
        ctrlY: '重做',
        ctrlS: '保存',
        delete: '删除选中的形状',
        enter: '结束正在绘制的折线',
        escape: '取消并返回浏览模式',
        zoom: '放大与缩小',
        reset: '让图像适应窗口',
        pan: '按住并拖动即可在任意模式下平移',
        help: '显示快捷键列表',
      },
      workingWithPolygons: '处理形状',
      polygonSteps: {
        step1: '点击某个形状将其选中',
        step2: '切换到与所需改动相匹配的模式',
        step3: '用鼠标完成修改',
        step4: '通过右侧列表隐藏、重命名、多选或删除形状',
        step5: '按 Ctrl+S 保存',
      },
      saveNote: '没有持续的自动保存。',
      saveNoteText:
        '只有按下保存或 Ctrl+S，或在面包屑导航、“时空图”按钮或“显示时空图”询问时选择“保存并离开”，您的工作才会被保存。切换到其他帧或图像不会保存——当前帧未保存的编辑将被丢弃。如果打开后该帧已在服务器上更改（跟踪运行已完成，或其他人已保存），保存将被拒绝并提示重新加载：覆盖它可能会删除其他帧上已跟踪的微管。在视频中，删除已跟踪的形状并保存会将其从所有帧中移除。',
      typeSpecific: '不同项目类型的差异',
      typeSpecificList: {
        microtubules:
          '微管：实例面板按轨迹给出稳定的颜色，支持自定义类型标签、按整条轨迹赋值、将微管传播到后续帧或项目中的其他图像、删除整条轨迹，以及打开时空图编辑器的“时空图”按钮。',
        sperm:
          '精子：实例面板可在绘制前选定当前细胞与部位，并可通过右键菜单重新指派。',
        disintegration:
          '解体球体：致密核心以绿色绘制。核心外占比与解体指数是在导出时计算的。',
      },
    },

    kymographs: {
      title: '时空图编辑器',
      description:
        '每条已跟踪的微管（一个 trackId）对应一张时空图：视频的每一帧占一行，沿微管采样。在时空图编辑器中，您可以修正 KymoButler 检测到的内容、补画它遗漏的轨迹并保存结果；导出随后测量您保存的内容。',
      opening: '打开方式',
      openingList: {
        projectPage: '从项目页面：切换到“时空图”并点击一张卡片。',
        videoEditor:
          '从视频编辑器（视频模式，微管项目）：“时空图”按钮会打开选中的微管（如果它已被跟踪），否则打开第一条。在时空图编辑器中，“视频编辑器”会回到您最后指向的那一行对应的帧，否则回到该微管的第一帧。',
        contextMenu: '右键点击一条折线并选择“显示时空图”。',
        untracked:
          '未跟踪的折线以只读方式打开：您可以查看其时空图和检测结果，但无法保存其轨迹。如果在编辑器打开时它已被跟踪，编辑器会改为打开对应的已跟踪微管。',
        precomputed:
          '视频完成跟踪后，时空图会在后台计算，因此打开微管时通常会立即显示其时空图。若尚未完成，编辑器会显示放大的微管缩略图，并提示正在计算时空图…，直到完整的时空图到达。在默认线宽 1 下，当前微管前后相邻的微管会被预先加载，因此切换上一个 / 下一个时会立即显示。',
      },
      editing: '编辑轨迹',
      editingList: {
        tools:
          '工具位于时空图左侧的工具栏中，与视频编辑器相同：V 选择，P 绘制（单击添加点，双击或按 Enter 完成，按 Esc 取消；从所选轨迹的端点开始绘制即可从该处延长它），S 拆分轨迹，方式与视频编辑器的切割相同（先单击轨迹，再单击穿过它的线段的两个端点；按 Esc 后退一步），J 合并两条轨迹，D 删除您单击的轨迹。焦点位于页面、时空图或工具栏时，Tab 和 Shift+Tab 依次切换工具（在其他位置，Tab 照常移动焦点），绘制、合并或切割进行到一半时则不起作用；再次单击当前工具会回到“选择”。（2026 年 12 月之前，D 为绘制，M 为合并。）',
        vertices:
          '拖动选中轨迹的顶点可移动它，右键点击顶点可删除它；按住 Shift 点击选中轨迹的某一段可插入一个顶点。',
        firstEdit:
          '对检测到的轨迹进行首次编辑时，会将其简化为锚点（Ramer–Douglas–Peucker，容差 0.5 列）并标记为已编辑（长虚线）；您绘制的轨迹为手动（短虚线）；检测到的轨迹保持实线。',
        rules:
          '沿一条轨迹，每个点所在的帧都晚于前一个点，点始终位于时空图内，且一条轨迹至少保留 2 个点。',
        splitMerge:
          '合并会在您点击的两个点处连接两条轨迹，点击顺序不限：较早的一条保留到其点为止，较晚的一条从其点开始，因此任何一帧都不会有两个点。',
        redetect:
          '“重新检测”经确认后替换所有轨迹，这是一步可以撤销的操作。编辑器中的“最低强度”仅在“重新检测”时生效。',
        metrics:
          '表格先在您的各点之间按线性插值补全每一帧，再用与检测轨迹相同的代码进行测量（2.5 帧平滑，暂停为每帧至多 0.10 列，一段运动至少持续 6 帧）。它使用编辑器中的线宽、沿线宽方向的合并方式和强度宽度。速度 CSV 下载的就是这些数值；表格显示“正在更新…”时，该按钮不可用，直到您的轨迹重新测量完成。“边缘”列在轨迹到达 kymograph 左端或右端时显示 ← → ↔，在到达第一帧或最后一帧（5 帧以内）时显示 ↑ ↓ ↕：此时它的运动被视野或记录时段截断。',
        display:
          '侧边栏中的“显示”与视频编辑器中的相同：平滑图像、带“自动”的直方图、最小值和最大值、亮度、对比度和重置。时空图在您的浏览器中根据其原始强度以通道颜色绘制。此浏览器按用户、视频和通道记住最小值、最大值、亮度和对比度，与视频编辑器的设置分开，平滑图像则对所有时空图通用；在您更改之前，最小值和最大值覆盖该时空图从最暗到最亮的全部强度，与视频编辑器相同。如果服务器不提供原始强度，则不提供最小值和最大值，亮度、对比度和平滑图像作用于服务器生成的图像。',
        hide: '工具栏和“轨迹”部分中的眼睛图标（按键 T）可隐藏轨迹，以便查看其下方的时空图；已更改帧的色带仍然显示。选择工具时轨迹会重新显示；轨迹隐藏时，Delete、撤销和重做均不可用，因为它们会更改您看不到的线条。此浏览器会记住该选择。',
      },
      shortcutGroups: {
        tools: '工具',
        actions: '编辑',
        view: '视图',
        navigation: '导航',
      },
      shortcutsList: {
        select: '选择',
        draw: '绘制或延长轨迹',
        split: '拆分',
        merge: '合并',
        deleteTrajectory: '删除选中的轨迹',
        undo: '撤销',
        redo: '重做',
        save: '保存',
        finish: '完成绘制',
        cancel: '取消绘制、合并或切割',
        deleteTool: '删除工具',
        cycleTools: '下一个 / 上一个工具',
        zoom: '放大 / 缩小、适应窗口',
        toggleTrajectories: '显示或隐藏轨迹',
        help: '键盘快捷键',
        prevNext: '上一条 / 下一条微管',
      },
      saving: '保存与共享',
      savingList: {
        perChannel: '轨迹按视频、微管和通道分别保存。',
        shared:
          '已保存的轨迹集属于项目：所有者和每位接受了共享的协作者看到并编辑的是同一个轨迹集。',
        inFlight:
          '一次保存存储的是您保存时的状态。保存进行期间做出的编辑或撤销保持未保存，第二次保存会等待第一次完成。',
        conflict:
          '如果在您打开之后其他人保存了同一张时空图，或该微管在视频中发生了变化，您的保存或“接受”会被拒绝并提示重新加载；不会覆盖任何内容。',
        unsaved:
          '在有未保存编辑时切换微管、通道或页面，会先询问：“保存并继续”、“放弃更改”或“取消”；关闭标签页时也会询问，包括保存尚未到达服务器的时候。',
        revert:
          '“恢复为自动检测”会删除已保存的轨迹集；时空图回到自动检测结果。',
      },
      reviewNote: '当分割发生变化时',
      reviewNoteText:
        '每次跟踪运行都会给每条微管分配新的 trackId，并且跟踪之后可能会自行再次运行；每一次，已保存的编辑都会跟随在至少 90% 的帧中折线完全相同的那条微管。如果它在某些帧上的几何形状发生了变化（它缺失的帧也计算在内），该轨迹集会被标记为“需要复核”，变化的帧会高亮显示，且在其长度变化时列会被重新缩放；“接受”（或保存）即表示确认。若找不到匹配，编辑会移到“孤立的编辑”中，您可以在那里将其关联到某条微管或删除。如果其微管之后又回来了（其折线被恢复），在您将这些编辑关联到它或删除它们之前，该微管在此通道上无法保存。视频正在分割或跟踪期间，其微管暂时消失的编辑也会列在那里：只有在完成后才能关联，而且它们通常会自行找回所属的微管。列在“孤立的编辑”中的编辑永远不会被导出。',
      projectPage: '项目页面上的时空图',
      projectPageText:
        '至少有一个已跟踪视频的微管项目会显示“帧 / 时空图”切换。所选视图保存在地址中，并在此浏览器中按项目记住。每个视频有一个分区，显示其帧数、微管数、已编辑数和需要复核数，并为每条微管显示一张卡片，每次 30 张（“显示更多”再添加 30 张）；通道对整个项目只选择一次。视频的微管在其分区接近屏幕时才加载，每次加载一个视频；在此之前由灰色占位卡片保留其位置。缩略图在首次需要时于后台生成，无需重新加载即可显示；已保存的轨迹会绘制在其上。',
      export: '导出',
      exportList: {
        allTracks:
          '导出包含每条已跟踪的微管，每个视频最多 300 条（未跟踪的视频：第一张含有折线的帧中的折线，最多 60 条）。',
        savedSets:
          '已保存的轨迹集（包括需要复核的）按保存的内容导出；0.01 µm/s 的速度阈值和强度下限只适用于自动检测。孤立的编辑不会导出，其微管不在当前分割中的编辑（视频正在重新分割或跟踪）也不会导出。',
        retrack:
          '如果视频在导出过程中被重新跟踪，改变了身份的微管会从导出中缺失，其已保存的编辑也包括在内：请重新导出。',
        measurement:
          '导出以强度宽度 5、并使用对话框中的线宽和合并方式测量每条轨迹，无论是已保存的还是检测到的；编辑器的表格使用编辑器的设置。',
        setChannels:
          '仅因在其上保存了轨迹集而被导出的通道，只列出在该通道上有轨迹集的微管。',
        columns:
          '新增列：trackId、source（auto、edited、manual）和 set_status（auto、saved、needs_review）；start_frame 和 end_frame 是从 0 开始计数的真实帧号。',
        frameSelection:
          '对于已跟踪的视频，帧选择只决定导出哪些视频；其时空图始终使用全部帧。强度剖面保留所选帧。',
        snr: 'SNR 现在沿每条轨迹在其自身的亚像素列上读取，检测到的和已保存的轨迹都一样，因此与此更改之前的导出不可比较。',
      },
    },

    // 导出
    exportFeatures: {
      title: '导出',
      description:
        '导出在后台运行，完成后会自动下载。每位用户同一时间只能有一个导出任务，结果是单个 ZIP 压缩包。',
      trackingWait:
        '微管和丝状伪足视频会在最后一帧分割完成后进行跨帧追踪，较长的视频需要数分钟。视频的任意一帧分割完成后，包含该视频的导出会等待其追踪完成，并在进度行中说明；两小时后导出会停止并请您重新导出。等待期间，项目页面会列出这些视频。追踪失败的视频导出时不含 trackId（微管视频也不含生长速率），导出会对此加以说明。',
      packageContents: '压缩包中的内容',
      contents: {
        originalImages: {
          title: '原始图像',
          description: '您上传的文件，保持原样。',
        },
        visualizations: {
          title: '可视化图',
          description:
            '带编号形状的叠加渲染图，颜色、线宽与透明度均可由您指定。',
        },
        annotations: {
          title: '标注',
          description:
            '按您勾选的格式输出的机器可读几何数据 — 微管项目还会始终包含 ImageJ 与 CVAT 文件。',
        },
        metrics: {
          title: '测量结果',
          description:
            '工作簿的表单取决于项目类型，可选 XLSX、CSV 或 JSON 格式。',
        },
      },
      annotationFormats: '标注格式',
      formats: {
        coco: 'COCO：检测框架的标准格式。带孔洞的多边形会导出为游程编码掩码。',
        yolo: 'YOLO：边界框，多边形写在注释行中。开放折线无法表示，会被跳过。',
        json: '自定义 JSON：完整坐标与元数据，精子项目还会按细胞分组。',
        imagej:
          'ImageJ RoiSet：可直接在 Fiji 的 ROI 管理器中打开的压缩包，每根纤维在每个切片上一个 ROI，按类别或轨迹着色。仅限微管项目，始终包含。',
        cvat: 'CVAT 1.1：折线，并以属性形式携带其轨迹身份。仅限微管项目，始终包含。',
      },
      calculatedMetrics: '按项目类型划分的测量结果',
      metricsDescription: '您得到的工作簿取决于所测量的内容：',
      metricsTable: {
        projectType: '项目类型',
        sheet: '表单及其内容',
        spheroid:
          'Polygon Metrics + Summary — 面积、周长、圆度、Feret 直径、实心度等，每个形状一行',
        spheroidInvasive:
          'Image Metrics — 每幅图像一行，含核心外占比、解体指数、核心与侵袭面积以及扩散指标面板',
        wound:
          'Polygon Metrics + Summary + WoundTimeSeries — 愈合曲线，并内嵌图表',
        sperm:
          'Sperm Metrics — 头部、中段、尾部与总长度，每个细胞一行。每张图像按其自身的像素尺寸换算（见 Pixel Size 列）：Olympus cellSens JPEG 或 TIFF 的像素尺寸在上传时读取，导出时输入的数值用于没有像素尺寸的图像',
        microtubules:
          'Microtubule Metrics + Channel Totals + Track Growth — 长度、各通道强度，以及视频中同一微管相对其上一次观测的变化（px/帧 与 µm/min），按帧、纤维与通道各一行；Track Growth 给出每条被追踪微管的生长速率，即对其长度随时间拟合的直线（µm/min，附 R² 与稳健估计）',
        microcapsule:
          'Microcapsule Metrics + Summary — 每个完整胶囊一行；被边缘截断的胶囊会被排除',
        neurite:
          'neurite_metrics — Neurites（每条初级神经突一行）和 Somas（每个胞体一行，含发育阶段），两者都需要像素尺寸；Intensity（胞体和神经突在每个通道上的强度，单位为相机原始计数，每帧、每通道、每类别一行——不需要像素尺寸；普通 PNG 或 JPG 视为一个名为 image 的通道）；以及 README 工作表',
      },
      scaleTitle: '像素尺寸与单位',
      scaleText:
        '填入以微米为单位的像素尺寸，所有长度与面积都会自动换算。若文件自带标定，该字段会自动填好。没有可用数值时导出会退回像素单位，请留意列标题中的单位。',
      howToExport: '如何导出',
      exportSteps: {
        step1: '打开项目并点击「导出」',
        step2: '选择要包含的图像，或全部包含',
        step3: '若需要微米单位请填写像素尺寸，并选择可视化配色',
        step4: '勾选所需的标注与测量格式',
        step5: '启动导出并等待 — 进度会实时显示',
        step6: '完成后压缩包会自动下载',
      },
      exportNote: '某个环节失败不会导致整个导出失败。',
      exportNoteText:
        '可选环节失败只会产生警告，压缩包的其余部分照常生成。对于微管强度，降级运行还会记录在压缩包内的 metrics_status.json 以及测量说明的开头 — 在依赖某张表单之前请先查看这两处。',
      flatFieldNote: '经不均匀照明校正的强度',
      flatFieldNoteText:
        '如果视频在上传时进行了不均匀照明校正，Microtubule Metrics 和时空图各表中的所有强度（包括背景）都是在校正后的图像中测量的，也就是编辑器中显示的图像。flatFieldProfile 列（时空图表中为 flat_field_profile）给出所用的分布，未校正处为空。请勿再次除以照明分布。Microtubule Metrics 中的 relativeIllumination 列表示每根微管接收到的光量（1 = 整幅图像的平均值）。在视野较暗的边缘，校正后的强度仍然偏低，因此比较强度前请剔除低于 0.85 的行。该界限来自同一台显微镜上的五次实验，请确认您的结论不依赖于其确切数值。',
    },

    // 自动化实验
    automatedEssays: {
      title: '自动化实验',
      description:
        '一项独立于项目体系之外的微管批量实验。上传一个装有 Nikon ND2 孔位记录的文件夹，即可为每根纤维得到一行结果：长度、沿纤维的强度及其局部背景。',
      howTo: '运行一个批次',
      steps: {
        step1: '从头像下方的菜单中打开「自动化实验」',
        step2: '把装有 .nd2 文件的文件夹拖到页面上，或使用选择文件夹按钮',
        channels:
          '如果文件夹提出了有关其通道的问题，上传后会立即弹出对话框提问；在您回答之前不会运行任何内容。没有问题的文件夹会立即开始。如果服务器暂时无法读取通道，任务卡片会说明这一点；一旦可以读取，运行会自动开始，或卡片会提供相应问题',
        step3: '等待 — 任务逐个执行，只要还有任务在运行，列表就会自动刷新',
        step4:
          '下载压缩包，或使用「重新运行」在不再次上传的情况下重新处理同一批文件。「重新运行」会先用任务已有的回答重新读取文件夹；如果没有其他问题，运行会立即开始，否则会在任务卡片上提问，若之前的回答已不再适用，还会说明原因',
      },
      results: '您会得到什么',
      resultsList: {
        csv: 'results.csv — 主通道每根微管一行，包含长度、沿纤维的强度及其背景。若荧光通道是一段短时间序列，则每根微管每帧一行（tirf_frame 列）。第 34–36 列给出读取强度所用的通道、其溶液通道以及该通道的文件',
        failures:
          'failures.csv — 每一个未能处理的孔位或视野及其原因。即使为空也始终会生成',
        focus:
          'focus_qc.csv — 每个视野一行，给出分割通道与测量通道的离焦评分。results.csv 中每根纤维也带有同一判定',
        overlays:
          '每个视野的叠加图：一张用于核对分割与其输入是否吻合，每个测量通道另有一张用于核对测量条带是否落在信号上',
        annotations: '每个视野一个 JSON 文件，包含追踪出的中心线及其长度',
        perChannel:
          'results_<KEY>.csv — 每个额外测量的通道各有一张表，例如 TIRF 640 对应 results_TIRF_640.csv，其行与 results.csv 相同且顺序一致。每个通道都沿同一批追踪出的纤维读取，并使用与自身波长相同的溶液通道；其离焦评分见 focus_qc_<KEY>.csv',
        wells:
          'wells.csv — 每个孔的每次记录一行：其文件、视野和帧数、所缺的通道，以及未被测量时的原因',
        runSettings:
          'run_settings.json — 决定本次运行的内容：每个通道的角色及由谁确定、哪张表对应哪个通道，以及卡片上显示的每条提示',
      },
      focusNote: '离焦标记仅供参考 — 不会丢弃任何数据。',
      focusNoteText:
        '它衡量画面中有多少面积被明显高于噪声的结构占据，因此密集覆盖的视野即使离焦也可能通过；它宁可保留数据，也不会贸然舍弃。其阈值是在单次采集上拟合的，所以换了曝光或相机就会在 reason 列中报告 out_of_calibration — 那是关于阈值的说明，而不是关于您这一帧的判断。',
      channelNote: 'IRM 用于分割，荧光用于测量。',
      channelNoteText:
        '模型是在 IRM 上训练的，因此纤维在 IRM 中追踪，每个荧光通道都沿这些轨迹读取。通道的用途由其名称决定，并与显微镜的光学配置和光路相互核对；通道和文件的顺序不起任何作用。若据此仍无法确定全部内容，页面会在上传后、任何运行之前立即提问：某个通道的角色（例如名为 New 的通道，或经 IRM 光路采集的 TIRF 488）、哪个通道写入 results.csv、哪个溶液通道属于某个测量通道、被记录两次的孔以哪次记录为准，以及缺少某个通道的孔是否测量。若运行本身有默认选择（results.csv 用最短波长、无溶液通道），该选项会被预先选中并标为建议。回答随任务保存，只要文件夹仍接受这些回答，每次重新运行都会使用；“稍后回答”会让任务继续等待。缺少 IRM 通道或主通道的孔无法测量任何内容，只能不测量：页面只提供这一选项，运行卡片会列出按回答不测量的每个孔。未经提问的运行（例如上传选项已指定通道的运行）会将此类孔报告为未测量，而不会改用其他通道分割。一个孔可以是包含全部通道的单个文件，也可以是每个通道一个文件——后者按文件名中的孔编号配对。',
      mainChannelNote: '有多个荧光通道时，由您选择写入 results.csv 的通道。',
      mainChannelNoteText:
        '每个荧光通道都会被测量，各自写入一张表。results.csv 是现有脚本读取的那张表，保存您在上传后选择的通道；默认预选波长最短的通道（TIRF 488 先于 TIRF 640），运行卡片会写明是哪个通道。只有在您作答后，测量通道才会使用其他波长的溶液通道：若文件夹中有溶液通道但没有与其同波长的，页面会询问哪个溶液通道属于它，建议为“无”。没有溶液通道时其溶液列留空，卡片也会注明。',
      retentionNote: '上传的文件会被清理，结果则不会。',
      retentionNoteText:
        '每次运行后输入文件都会保留 30 天，因此任何一次运行都无需重新上传即可重跑。若某次运行留下了已记录但未测量的通道、因某个通道没有角色而停止，或有孔位未被测量（无论原因为何），则这些文件会一直保留，直到您删除该运行。结果会一直保留，直到您删除该任务。等待回答通道问题的任务同样保留其文件 30 天，自上传或最后一次回答起计算；若一直未回答，任务会过期，需要重新上传该文件夹。',
      flatFieldNote: '默认校正不均匀照明。',
      flatFieldNoteText:
        'TIRF 视野边缘较暗，因此运行会根据其自身的溶液通道测量照明分布，并用它除 signal_minus_background 和 net_mean_intensity；flat_field_profile 列给出所用分布，其他所有列保持原始值。没有可用溶液通道的通道不做校正，运行卡片会注明。在上传页面关闭“校正不均匀照明”即可得到简单差值；“重新运行”会保留该选择。',
    },

    // Segmenter
    segmenter: {
      title: 'Segmenter',
      description:
        '一个独立的多边形标注工具，拥有自己的数据集与类别调色板，与项目体系和分割编辑器彼此独立。',
      features: {
        datasets: '创建数据集并向其中上传静态图像；数据集仅您本人可见。',
        classes:
          '自定义类别的名称与颜色。删除类别时其多边形会保留，只是取消该类别的指派。',
        polygons:
          '绘制、编辑与删除闭合多边形，并为每个多边形指定类别。完全支持相互重叠的多边形。',
        saving:
          '保存必须显式触发 — 使用保存按钮或 Ctrl+S — 若已有标注加载失败则会禁用保存，以免空白画布覆盖掉真实成果。',
      },
      scopeNote: '目前仅支持手动标注。',
      scopeNoteText:
        'Segmenter 尚未引入任何机器学习：没有预标注、没有主动学习，也没有导出功能。可通过 /segmenter 访问。',
    },

    // 共享
    sharedProjects: {
      title: '共享与协作',
      description:
        '通过电子邮件或链接把项目共享给同事。对方接受后，项目会出现在他们自己的仪表板中。',
      sharingFeatures: '共享所授予的权限',
      features: {
        collaborative:
          '协作访问：协作者可以查看、编辑标注、运行分割、导出并将项目标记为已审核 — 但不能重命名项目，也不能更改其类型或分割模型，这些仅限所有者',
        emailInvite:
          '邮件邀请：无论邮件是否送达，共享都已生效 — 邮件投递可能需要数分钟',
        linkShare: '链接共享：链接会绑定到接受它的人，可选设置有效期',
        revokeAccess: '可随时撤销，立即生效',
        multipleCollaborators: '协作者数量不限，各自可把项目归入自己的文件夹',
      },
      howToShare: '共享步骤',
      shareSteps: {
        step1: '打开要共享的项目',
        step2: '在项目工具栏中点击「共享」',
        step3: '输入协作者的电子邮箱，或创建一个链接',
        step4: '发送邀请',
        step5: '在同一个对话框中管理或撤销共享，每一条都会显示其状态',
      },
      permissionsNote: '共享意味着协作，而不仅仅是只读。',
      permissionsNoteText:
        '协作者可以修改标注；在视频中，他们的改动与您的改动一样会波及所有帧。只有所有者才能重命名项目、更改其类型、继续对外共享或删除它。',
    },

    // Public API
    publicApi: {
      title: '公共 API',
      intro:
        '模型在应用中能做的一切，脚本和其他程序也可以通过带版本号的 HTTP API 使用。发送一张图像，即可按您选择的格式取回分割结果。系统不保存任何内容：不会创建项目，响应发出后图像即被丢弃。',
      keyHeading: '获取密钥',
      keyStep1: '打开 设置 → API。',
      keyStep2: '为密钥命名，可选择设置有效期，然后创建。',
      keyStep3: '请立即复制。系统只保存密钥的哈希值，因此之后无法再次显示。',
      keyNoteLabel: '不要把密钥放进 URL',
      keyNoteText:
        '只在 Authorization 请求头中发送密钥。放在 URL 中的密钥会被拒绝，并且您应当撤销它，因为 URL 会被写入日志。',
      requestHeading: '第一个请求',
      requestText: '先列出模型，再分割一张图像：',
      formatsHeading: '输出格式',
      formatsText: '通过 output_format 字段选择：',
      formatCol: '格式',
      formatWhatCol: '返回内容',
      formatJson:
        'JSON 形式的对象：带孔洞的多边形或折线，坐标为图像像素。默认格式。',
      formatCoco: 'COCO 实例标注。',
      formatMask: '16 位标签图像：每个对象有自己的像素值，0 为背景。',
      formatImagej: '用于 ImageJ / Fiji 的 RoiSet.zip。',
      formatYolo: '打包为 zip 的 YOLO 分割标签。仅适用于多边形模型。',
      modelsHeading: '模型及其参数',
      modelsText:
        '全部十三个模型均可使用。并非每个模型都读取每个参数：threshold 和 detect_holes 只对部分模型有效，对其余模型会被拒绝，因此请通过 GET /api/v1/models 查询每个模型接受什么、返回什么。',
      depthNoteLabel: '16 位图像',
      depthNoteText:
        '微管模型和两个神经突/胞体模型按完整位深使用 16 位图像。对于其他所有模型，16 位图像会先被拉伸为 8 位，响应中会以警告说明。',
      jobsHeading: '更大的图像与批量处理',
      jobsText:
        '对 /segment 的请求会一直保持连接，直到模型运行结束。对于超过 4096 × 4096 像素的图像或大量图像，请通过 POST /api/v1/jobs 创建任务：上传会立即返回，您轮询任务状态，并在每张图像完成后取回结果——输出格式在那时再选择。一个任务最多可包含 20 张图像，每张最大 8192 × 8192 像素（spheroid_disintegration 模型为 4096 × 4096），结果保留 24 小时。',
      limitsHeading: '限制',
      limit1: '图像最大 4096 × 4096 像素、64 MiB。',
      limit2: '每个密钥每分钟 120 个请求、同时 2 个分割任务。',
      limit3: '每个请求一张图像。视频、ND2 文件和跟踪仅在应用中提供。',
      referenceHeading: '完整参考',
      referenceText:
        '所有字段、错误和示例都在交互式参考中；OpenAPI 文档为代码生成器描述了同一份契约。',
      referenceDocs: '交互式参考',
      referenceOpenApi: 'OpenAPI 文档',
    },

    // 疑难解答
    troubleshooting: {
      title: '疑难解答',
      description: '用户真正会遇到的问题，以及它们的成因。',
      table: {
        symptom: '现象',
        cause: '原因与处理',
      },
      items: {
        uploadRejected: {
          symptom: '文件在上传开始前就被拒绝',
          cause:
            '单张图像上限为 20 MB。更大的 TIFF 会按堆栈处理，适用 100 GB 的上限；但单页彩色 TIFF 除外，它仍是普通图像（上限 512 MB）。通道名称超过 64 个字符会被直接拒绝 — 请用更短的标签重新导出。',
        },
        darkFrames: {
          symptom: '画面几乎全黑',
          cause:
            '高位深数据需要设置窗宽窗位。请使用该通道的「最小值」「最大值」滑块；每个通道各有自己的窗口。',
        },
        noDetections: {
          symptom: '模型几乎没有检出结果',
          cause:
            '请先检查对比度与项目类型 — 阈值在任何地方都无法调整，每个模型使用其验证时确定的取值。如果该项目类型允许选择模型，更准确的模型可能有帮助；如果检测结果与图像内容无关，则说明分割的是错误的通道。',
        },
        wrongChannel: {
          symptom: '形状很多，却与图像中的任何结构都对不上',
          cause:
            '分割的是错误的通道。请在通道列表中明确设置分割源；微管模型只适用于 IRM。',
        },
        colorsChange: {
          symptom: '目标的颜色在不同帧之间发生变化',
          cause:
            '该容器的跨帧追踪尚未完成。颜色取决于轨迹身份，因此未被追踪的帧会得到新颜色。',
        },
        exportSlow: {
          symptom: '导出停在 95 %',
          cause:
            '那是压缩阶段。对于大型项目，尤其是包含时空图时，确实需要一些时间。',
        },
        lostEdits: {
          symptom: '修改不见了',
          cause:
            '切换到其他帧或图像不会保存，重新分割会替换该帧的分割结果。继续之前请按 Ctrl+S。如果保存因该帧在服务器上已更改而被拒绝，请重新加载该帧并重做编辑。',
        },
      },
      helpNote: '仍未解决？',
      helpNoteText:
        '请使用反馈按钮提交缺陷报告或功能建议 — 它会直接送达维护者。',
    },

    // 页脚导航
    footer: {
      backToHome: '返回首页',
      backToTop: '返回顶部',
    },
  },
  legal: {
    terms: {
      title: '服务条款',
      lastUpdated: '最后更新：2025年1月',
      disclaimer: '使用SpheroSeg即表示您同意这些条款。请仔细阅读。',
      sections: {
        acceptance: {
          title: '1. 条款接受',
          content:
            '通过访问或使用SpheroSeg（"服务"），您同意受这些服务条款（"条款"）以及所有适用法律法规的约束。如果您不同意这些条款中的任何一项，您被禁止使用此服务。这些条款构成您与SpheroSeg之间具有法律约束力的协议。',
        },
        useLicense: {
          title: '2. 使用许可和允许用途',
          content: '使用SpheroSeg的权限被授予用于：',
          permittedUses: [
            '个人、非商业研究目的',
            '学术和教育研究',
            '科学出版物和研究',
            '生物医学研究和分析',
          ],
          licenseNote:
            '这是许可的授予，而不是所有权的转让。未经明确书面同意，您不得将服务用于商业目的。',
        },
        dataUsage: {
          title: '3. 数据使用和机器学习',
          importantTitle: '重要：您的数据使用',
          importantContent:
            '通过将图像和数据上传到SpheroSeg，您同意我们使用这些数据来改进和训练我们的机器学习模型，以获得更好的分割准确性。',
          ownershipTitle: '数据所有权：',
          ownershipContent:
            '您保留对上传到SpheroSeg的所有数据的所有权。但是，通过使用我们的服务，您授予我们以下权限：',
          permissions: [
            '处理您的图像进行分割分析',
            '使用上传的数据（匿名形式）来改进我们的ML算法',
            '通过持续学习提高模型准确性',
            '开发新功能和分割能力',
          ],
          protectionNote:
            '用于ML训练的所有数据都经过匿名处理，并剥离识别信息。未经明确同意，我们不会与第三方共享您的原始数据。',
        },
        userResponsibilities: {
          title: '4. 用户责任',
          content: '您同意：',
          responsibilities: [
            '仅将服务用于合法目的',
            '尊重知识产权',
            '不试图逆向工程或破坏服务',
            '在创建账户时提供准确信息',
            '维护您账户凭据的安全',
          ],
        },
        serviceAvailability: {
          title: '5. 服务可用性和限制',
          content:
            '虽然我们努力维持服务的持续可用性，但SpheroSeg按"原样"提供，不提供任何类型的保证。我们不保证不间断的访问，服务可能会受到维护、更新或临时不可用的影响。',
        },
        limitationLiability: {
          title: '6. 责任限制',
          content:
            '在任何情况下，SpheroSeg、其开发人员或关联公司都不对任何间接、偶然、特殊、后果性或惩罚性损害负责，包括但不限于数据丢失、利润或商业机会损失，这些损害源于您对服务的使用。',
        },
        privacy: {
          title: '7. 隐私和数据保护',
          content:
            '您的隐私对我们很重要。请查看我们的隐私政策，该政策规定了我们如何收集、使用和保护您的个人信息和研究数据。',
        },
        changes: {
          title: '8. 条款变更',
          content:
            '我们保留随时修改这些条款的权利。变更将在发布后立即生效。您继续使用服务即表示接受修改后的条款。',
        },
        termination: {
          title: '9. 终止',
          content:
            '任何一方都可以随时终止本协议。终止后，您访问服务的权利将立即停止，尽管这些条款在先前使用方面仍然有效。',
        },
        governingLaw: {
          title: '10. 适用法律',
          content:
            '这些条款受适用法律管辖和解释。任何争议将通过有约束力的仲裁或在有管辖权的法院解决。',
        },
      },
      contact: {
        title: '联系信息：',
        content: '如果您对这些条款有疑问，请通过prusek@utia.cas.cz联系我们',
      },
      navigation: {
        backToHome: '返回首页',
        privacyPolicy: '隐私政策',
      },
    },
    privacy: {
      title: '隐私政策',
      lastUpdated: '最后更新：2025年1月',
      disclaimer:
        '您的隐私对我们很重要。本政策解释了我们如何收集、使用和保护您的数据。',
      sections: {
        introduction: {
          title: '1. 介绍',
          content:
            '本隐私政策解释了SpheroSeg（"我们"、"我们的"）在您使用我们的显微图像分割和分析平台时如何收集、使用、保护和共享您的信息。通过使用我们的服务，您同意本政策中描述的数据实践。',
        },
        informationCollected: {
          title: '2. 我们收集的信息',
          content:
            '当您创建账户、上传图像、创建项目并与我们的服务互动时，我们收集您直接提供给我们的信息。',
          personalInfo: {
            title: '2.1 个人信息',
            items: [
              '姓名和电子邮件地址',
              '机构或组织隶属关系',
              '账户凭据和偏好设置',
              '支持请求的联系信息',
            ],
          },
          researchData: {
            title: '2.2 研究数据和图像',
            ownershipTitle: '您的研究数据',
            ownershipContent:
              '您保留对上传到SpheroSeg的所有图像和研究数据的完全所有权。我们从不声称拥有您内容的所有权。',
            items: [
              '您上传用于分析的图像',
              '项目元数据和设置',
              '分割结果和注释',
              '分析参数和自定义配置',
            ],
          },
          usageInfo: {
            title: '2.3 使用信息',
            items: [
              '日志数据和访问时间戳',
              '设备信息和浏览器类型',
              '使用模式和功能交互',
              '性能指标和错误报告',
            ],
          },
        },
        mlTraining: {
          title: '3. 机器学习和数据改进',
          importantTitle: '重要：您的数据用于AI训练',
          importantIntro:
            '为了持续改进我们的分割算法，我们可能使用上传的图像和数据来训练和增强我们的机器学习模型。',
          controlTitle: '您完全控制您的数据：',
          controlContent:
            '在创建账户时，您可以选择是否允许您的数据用于ML训练。您可以随时更改这些偏好设置。',
          manageTitle: '管理您的同意：',
          manageContent:
            '转到设置→仪表板中的隐私选项卡。在那里您可以启用或禁用ML训练同意，并选择可以使用您数据的特定目的（算法改进、功能开发）。',
          howWeUse: {
            title: '我们如何使用您的数据进行ML：',
            items: [
              '模型训练：图像用于训练分割算法以获得更好的准确性',
              '算法增强：您的分割修正有助于改进自动检测',
              '功能开发：使用模式指导新分析工具的开发',
              '质量保证：数据帮助验证和测试新模型版本',
            ],
          },
          protection: {
            title: 'ML训练中的数据保护：',
            items: [
              '匿名化：所有数据在ML训练中使用前都经过匿名处理',
              '元数据删除：个人和机构识别信息被删除',
              '安全处理：训练在安全、隔离的环境中进行',
              '无原始数据分发：您的原始图像从不与第三方共享',
            ],
          },
        },
        howWeUse: {
          title: '4. 我们如何使用您的信息',
          content: '我们使用收集的信息来：',
          purposes: [
            '提供和维护分割服务',
            '处理您的图像并生成分析结果',
            '改进我们的算法并开发新功能',
            '与您就您的账户和更新进行沟通',
            '提供技术支持和故障排除',
            '遵守法律义务并保护我们的权利',
          ],
        },
        dataSecurity: {
          title: '5. 数据安全和保护',
          content: '我们实施强有力的安全措施，包括：',
          measures: [
            '传输和静态数据的加密',
            '定期安全审计和漏洞评估',
            '访问控制和身份验证系统',
            '安全备份和灾难恢复程序',
            '员工安全培训和访问限制',
          ],
        },
        dataSharing: {
          title: '6. 数据共享和第三方',
          noSaleStatement: '我们不出售您的个人信息或研究数据。',
          sharingContent: '我们只在以下有限情况下共享信息：',
          circumstances: [
            '经您明确同意',
            '遵守法律义务或法院命令',
            '与帮助运营我们平台的可信服务提供商（在严格保密协议下）',
            '保护我们的权利、安全或财产',
            '以匿名、汇总形式用于研究出版物（经您同意）',
          ],
        },
        privacyRights: {
          title: '7. 您的隐私权利和选择',
          content: '您有权：',
          rights: [
            '访问：请求您的个人数据和研究内容的副本',
            '更正：更新或纠正不准确的信息',
            '删除：请求删除您的账户和相关数据',
            '可移植性：以机器可读格式导出您的数据',
            '选择退出：请求排除在ML训练之外。注意：这可能限制以下功能：自动分割准确性、个性化模型推荐、自适应阈值建议、批处理优化以及未来的AI驱动改进。请联系支持以了解对您账户的具体影响。',
            '限制：限制我们如何处理您的信息',
          ],
          contactNote:
            '要行使这些权利，请通过prusek@utia.cas.cz联系我们。我们将在30天内回复。',
        },
        dataRetention: {
          title: '8. 数据保留',
          content: '我们区分个人数据和ML训练数据：',
          categories: [
            '个人/账户数据：所有个人标识符、个人资料信息、账户设置和交易历史将在账户关闭后90天内永久删除。',
            '研究数据：与您账户关联的原始图像和项目数据将在账户关闭后90天内删除。',
            'ML训练数据：用于ML训练的数据首先被匿名化/化名化以删除所有个人标识符。这些匿名数据可能被无限期保留以保持模型改进，除非您特别选择退出ML训练或请求完全删除。',
            '选择退出选项：您可以通过联系prusek@utia.cas.cz请求完全删除所有数据，包括匿名化的ML训练数据。处理时间通常为30天。',
          ],
        },
        internationalTransfers: {
          title: '9. 国际数据传输',
          content:
            '您的数据可能在您所在国家以外的国家进行处理。我们确保为国际传输提供适当的保障和保护，包括标准合同条款和充分性决定。',
        },
        childrensPrivacy: {
          title: '10. 儿童隐私',
          content:
            '我们的服务面向研究人员，不针对16岁以下的儿童。我们不会故意收集16岁以下儿童的个人信息。如果我们发现此类收集，我们将及时删除信息。',
        },
        policyChanges: {
          title: '11. 本政策的变更',
          content:
            '我们可能会更新本隐私政策以反映我们实践或法律要求的变化。我们将通过电子邮件或我们网站上的显著通知告知您重大变更。继续使用即表示接受更新的条款。',
        },
        contact: {
          title: '12. 联系信息',
          dpo: '数据保护官：prusek@utia.cas.cz',
          general: '一般查询：prusek@utia.cas.cz',
          postal: '邮政地址：',
          address: {
            line1: 'ÚTIA AV ČR',
            line2: 'Pod Vodárenskou věží 4',
            line3: '182 08 布拉格8',
            line4: '捷克共和国',
          },
        },
      },
      navigation: {
        backToHome: '返回首页',
        termsOfService: '服务条款',
      },
    },
  },
  contextMenu: {
    propagateToImages: '传播到其他图像…',
    propagateSelectedToImages: '将所选 {{count}} 条传播到其他图像…',
    propagateSelectedTracks: '传播选中的微管（{{count}}）',
    confirmPropagateSelected: '传播 {{count}} 个选中的微管？',
    propagateSelectedDescription:
      '这将覆盖 {{count}} 个选中微管在视频所有后续帧中的形状。此操作无法撤销。',
    propagateTrack: '传播到后续帧',
    removeSomaAssignment: '从 {{soma}} 移除',
    confirmPropagateTrack: '传播到后续帧？',
    propagateTrackDescription:
      '这将覆盖该微管在视频所有后续帧中的形状。此操作无法撤销。',
    deleteTrack: '删除整条轨迹',
    confirmDeleteTrack: '删除整条微管轨迹？',
    deleteTrackDescription:
      '这将从视频的全部 {{count}} 帧中删除该微管。此操作无法撤销。',
    deleteMicrotubule: '删除微管…',
    deleteSelected: '删除 {{count}} 条微管…',
    confirmDeleteSelected: '删除 {{count}} 条微管？',
    deleteSelectedDescription:
      '将删除全部 {{count}} 条选中的微管。此操作无法撤销。',
    confirmDeleteScopeSelected: '删除 {{count}} 条微管？',
    confirmDeleteScope: '删除该微管？',
    deleteScopeDescription:
      '该微管在整个视频中被跟踪。仅从当前帧删除，还是从所有帧删除？此操作无法撤销。',
    deleteScopeSelectedDescription:
      '选中的微管在整个视频中被跟踪。仅从当前帧删除，还是从所有帧删除？此操作无法撤销。',
    deleteScopeThisFrame: '仅当前帧',
    deleteScopeAllFrames: '所有帧',
    deleteScopeAllFramesCount: '全部 {{count}} 帧',
    editPolygon: '编辑多边形',
    splitPolygon: '分割多边形',
    deletePolygon: '删除多边形',
    confirmDeletePolygon: '您确定要删除此多边形吗？',
    deletePolygonDescription: '此操作不可撤销。多边形将从分割中永久删除。',
    duplicateVertex: '复制顶点',
    deleteVertex: '删除顶点',
    editPolyline: '编辑折线',
    deletePolyline: '删除折线',
  },
  websocket: {
    reconnecting: '正在重新连接服务器...',
    reconnected: '服务器连接已恢复',
    connected: '已连接到实时更新',
    disconnected: '已断开实时更新',
  },
  metrics: {
    info: '指标仅针对外部多边形进行评估。内部多边形（孔洞）的面积会自动从相应的外部多边形中减去。',
    area: '面积',
    perimeter: '周长',
    equivalentDiameter: '等效直径',
    circularity: '圆形度',
    feretMax: 'Feret最大值',
    feretMin: 'Feret最小值',
    compactness: '紧密度',
    convexity: '凸性',
    solidity: '实心度',
    sphericity: '球形度',
    feretAspectRatio: 'Feret纵横比',
    disintegrationIndex: '分解指数',
    wassersteinW1: 'Wasserstein W1',
    referenceMode: '参考模式',
    totalSpheroidArea: '球体总面积',
    coreArea: '核心面积',
    invasionArea: '侵袭面积',
    noPolygonsFound: '未找到可分析的多边形',
  },
  keyboardShortcuts: {
    title: '键盘快捷键',
    buttonLabel: '快捷键',
    viewMode: '查看模式',
    editVertices: '编辑顶点模式',
    addPoints: '添加点模式',
    createPolygon: '创建新多边形',
    sliceMode: '切片模式',
    deleteMode: '删除模式',
    holdToAutoAdd: '按住以自动添加点',
    undo: '撤销',
    redo: '重做',
    deleteSelected: '删除选定的多边形',
    cancelOperation: '取消当前操作',
    zoomIn: '放大',
    zoomOut: '缩小',
    resetView: '重置视图',
    helperText: '这些快捷键在分割编辑器中工作，以便更快、更方便地工作。',
  },
  accessibility: {
    toggleSidebar: '切换侧边栏',
    toggleMenu: '切换菜单',
    selectLanguage: '选择语言',
    selectTheme: '选择主题',
    breadcrumb: '面包屑导航',
    pagination: '分页',
    close: '关闭',
    more: '更多',
    goToPreviousPage: '转到上一页',
    goToNextPage: '转到下一页',
    previousPage: '上一页',
    nextPage: '下一页',
    morePages: '更多页面',
    previousSlide: '上一张幻灯片',
    nextSlide: '下一张幻灯片',
    gridView: '网格视图',
    listView: '列表视图',
  },
  sharing: {
    processingInvitation: '正在处理邀请...',
    share: '分享',
    shared: '已分享',
    shareProject: '分享项目',
    shareDescription: '与同事和合作者分享项目"{{title}}"',
    shareByEmail: '通过邮件分享',
    shareByLink: '通过链接分享',
    emailAddress: '邮箱地址',
    enterEmailPlaceholder: '输入邮箱地址',
    sendInvitation: '发送邀请',
    sending: '发送中...',
    emailSent: '邮件邀请已发送！',
    emailRequired: '邮箱地址为必填项',
    emailShareFailed: '发送邮件邀请失败',
    linkExpiry: '链接过期时间',
    neverExpires: '永不过期',
    hours: '小时',
    days: '天',
    generateLink: '生成链接',
    linkCopied: '链接已复制到剪贴板！',
    sharedWithYou: '与您分享',
    sharedBy: '分享者：',
    sharedProjects: '共享项目',
    noSharedProjects: '没有项目与您分享',
    removeFromShared: '从共享中移除',
    acceptInvitation: '接受邀请',
    invitationAccepted: '邀请已接受！项目已添加到您的仪表板。',
    generating: '生成中...',
    linkGenerated: '分享链接已创建！',
    linkCopyFailed: '复制链接失败',
    linkShareFailed: '生成分享链接失败',
    emailInvitations: '邮件邀请',
    shareLinks: '分享链接',
    shareRevoked: '分享已被撤销',
    acceptedUsers: '已接受用户',
    pendingInvitations: '待处理邀请',
    joinedViaLink: '通过链接加入',
    activeShareLinks: '活跃分享链接',
    joinedOn: '加入时间',
    sentOn: '发送时间',
    joinedViaLinkOn: '加入时间',
    resendInvitation: '重新发送邀请',
    invitationResent: '邀请重新发送成功',
    resendFailed: '重新发送邀请失败',
    revokeAccess: '撤销访问权限',
    cancelInvitation: '取消邀请',
    revokeShareFailed: '撤销分享失败',
    failedToLoadShares: '加载分享失败',
    status: {
      pending: '待处理',
      accepted: '已接受',
      revoked: '已撤销',
    },
    invitationExpired: '此邀请已过期',
    invitationInvalid: '无效邀请',
    loginToAccept: '请登录以接受此邀请',
    accepting: '接受中',
    redirectingToProject: '重定向到项目',
    invitedEmail: '邀请邮箱',
    loadingShare: '加载分享信息...',
    projectSharedBy: '项目分享者',
    signInRequired: '需要登录',
    signInToAccept: '请登录以接受此邀请',
    signInButton: '登录',
    goToProject: '转到项目',
    backToHome: '返回首页',
    acceptFailed: '接受邀请失败',
    differentEmail: '此邀请针对不同的邮箱地址',
  },
  error: '错误',
  segmentationEditor: {
    reloadingSegmentation: '重新加载分割...',
    loadingFrame: '正在加载帧...',
    segmenting: '分割中...',
    waitingInQueue: '队列中等待...',
    retryingLoad: '加载遇到问题，正在重试...',
    error: {
      title: '分割错误',
      description: '加载分割数据时发生错误。这可能是由于网络问题或服务器问题。',
      errorDetails: '错误详情',
      tryAgain: '重试',
      unsavedChanges: '未保存的更改',
      imageLoadFailed: '图像加载失败。请刷新页面后重试。',
    },
    export: {
      exportAllMetrics: '导出所有指标为XLSX',
      exportUnavailable: '导出不可用',
      loading: '加载中...',
    },
  },
  footer: {
    appName: 'SpheroSeg',
    description:
      '面向生物医学研究者的显微图像分割与分析平台——涵盖球状体、伤口愈合、精子、微胶囊、微管与神经元，提供从图像到测量的 AI 工具。',
    contact: '联系方式',
    institution: '机构',
    institutionName: 'ÚTIA AV ČR',
    address: '地址',
    addressText: 'Pod Vodárenskou věží 4, 182 08 Prague 8',
    resources: '资源',
    documentation: '文档',
    features: '功能',
    tutorials: '教程',
    research: '研究',
    legal: '法律',
    termsOfService: '服务条款',
    privacyPolicy: '隐私政策',
    contactUs: '联系我们',
    developedAt: '开发于',
    designBy: '设计',
  },
  filopodiaTracks: {
    title: '轨迹',
    resetHint: '重置轨迹视图',
    trails: '轨迹线',
    tail: '向前追溯帧数',
    head: '向后预览帧数',
    width: '轨迹线宽度',
    hideEnded: '隐藏已结束轨迹的轨迹线',
    anchor: '跟随',
    anchorTip: '尖端',
    anchorMiddle: '中点',
    numbers: '轨迹编号',
    fill: '轮廓填充',
    colorBy: '着色依据',
    colorTrack: '轨迹',
    colorLength: '长度',
    colorDuration: '持续时间',
    frames: '{{count}} 帧',
    minFrames: '最短轨迹（帧）',
    onlySelected: '仅显示选中的轨迹',
    loadFailed: '无法加载轨迹。',
    refreshFailed: '无法重新加载轨迹。当前显示的是最近一次读取的状态。',
    empty: '暂无轨迹。所有帧完成分割且视频跟踪结束后，轨迹会显示在此处。',
    sort: '排序依据',
    sortNumber: '编号',
    sortStart: '首帧',
    sortDuration: '持续时间',
    sortLength: '平均长度',
    rowHint:
      '{{id}}，第 {{from}}–{{to}} 帧。点击可选中，点击其时间轴可跳转到该帧。',
    untracked: '此视频中有 {{count}} 个轮廓没有轨迹。',
    selected: '轨迹 {{number}}',
    goFirst: '转到其首帧',
    goLast: '转到其末帧',
    deselect: '取消选择',
    detailFrames: '帧',
    detailMissing: '缺失的帧',
    detailLength: '平均长度（最小–最大）',
    detailNow: '当前帧的长度',
    estimate: '长度根据已保存的轮廓估算，仅供查看。测量请使用导出结果。',
  },
  microtubule: {
    instancePanel: '微管实例',
    instance: '微管',
    hideInstance: '隐藏微管',
    showInstance: '显示微管',
    renameInstance: '重命名微管',
    hideAll: '全部隐藏',
    showAll: '全部显示',
    type: {
      set: '设置类型',
      setForSelected: '为 {{count}} 个选中项设置类型',
      none: '无',
      newLabel: '新建标签…',
      renameLabel: '重命名标签',
      deleteLabel: '删除标签',
      manageLabels: '类型标签',
      labelName: '名称',
      labelNamePlaceholder: '例如 α-微管蛋白',
      labelColor: '颜色',
      labelDialogDescription: '为微管蛋白类型命名并选择颜色。',
      updated: '微管类型已更新',
      updateFailed: '更新微管类型失败',
      createFailed: '创建标签失败',
      renameFailed: '重命名标签失败',
      deleteFailed: '删除标签失败',
      loadFailed: '加载类型标签失败',
      duplicateName: '已存在同名标签',
    },
    color: {
      label: '颜色：',
      byInstance: '实例',
      byLabel: '标签',
    },
  },
  sperm: {
    instancePanel: '精子实例',
    instance: '精子',
    newInstance: '新实例',
    unassigned: '未分配',
    unclassified: '未分类',
    part: {
      head: '头部',
      midpiece: '中段',
      tail: '尾部',
    },
    setAsHead: '设为头部',
    setAsMidpiece: '设为中段',
    setAsTail: '设为尾部',
    assignTo: '分配给',
    export: {
      description: '将精子形态学测量结果（头部、中段和尾部长度）导出到 Excel。',
      calibration: '校准系数',
      instances: '实例',
      polylines: '折线',
      button: '导出精子指标',
      failed: '导出精子指标失败',
    },
  },
  feedback: {
    buttonTitle: '发送反馈',
    buttonLabel: '报告错误或想法',
    buttonAriaLabel: '打开反馈表单',
    title: '发送反馈',
    subtitle: '发现错误或有想法？告诉我们——我们会阅读每一份反馈。',
    typeBug: '错误报告',
    typeFeature: '功能请求',
    titleLabel: '标题',
    titlePlaceholder: '简短描述',
    bodyLabel: '详细信息',
    bodyPlaceholder: '重现步骤、预期行为、相关截图等...',
    submit: '提交',
    submittedSuccess: '谢谢！您的反馈已发送。',
    submitFailed: '发送反馈失败',
    submittedNoEmail: '谢谢！您的反馈已记录（邮件通知待发送）。',
    attachmentStoreFailed:
      '您的报告已发送，但附件未能存储——请重新尝试添加附件。',
    attachmentPrompt:
      '将文件拖到此处，或点击选择——截图或报告所涉及的视频/ND2（最大 50 GB）',
    attachmentTooLarge: '文件过大——限制为 50 GB',
    attachmentInvalidType: '不支持的文件类型（仅限图片、视频或 ND2）',
    removeAttachment: '移除附件',
    uploading: '上传中…',
  },
  editor: {
    channelSwitcher: {
      title: '通道',
      detectionSource: '分割源',
    },
    kymograph: {
      title: '时空图',
      sourceChannel: '源通道',
      computing: '正在计算时空图…',
      downloadPng: 'PNG',
      showKymograph: '显示时空图',
      axisTime: '时间 (帧)',
      axisAlong: '沿微管 (px) →',
      zoomIn: '放大',
      zoomOut: '缩小',
      fit: '适应窗口',
      empty: '无法计算微管图。',
      velocityComputing: '正在分析速度…',
      widthLabel: '强度宽度',
      widthHint: '围绕每条轨迹采样的条带宽度 (px)，用于信号与背景强度的比较。',
      minIntensityLabel: '最低强度',
      minIntensityHint:
        '隐藏高出自身局部背景不足该原始强度单位数的轨迹。绝对值——与显示缩放无关——但不可跨通道比较。留空或 0 显示全部。',
      lineWidthLabel: '线宽',
      lineWidthHint:
        '沿微管采样的线宽 (px)，垂直于微管方向测量。设为 1 时仅采样单个像素。',
      lineReduceLabel: '沿线宽方向',
      lineReduceHint:
        '线宽方向上的像素如何合并为一个值。平均值与 ImageJ 一致；最大值更亮，但会被个别过亮像素影响。',
      lineReduceMean: '平均值',
      lineReduceMax: '最大值',
      colVelocity: '净速度',
      colRunLength: '运动长度 (µm)',
      colRunTime: '运动时长 (s)',
      colIntensity: '强度 (信号−背景)',
      colEdge: '边缘',
      colBright: '亮度',
      brightHint: '强度异常值——可能是多马达聚集体，而非单个马达。',
      colSnr: '信噪比',
      edge: {
        left: '到达左端（越过微管末端继续延伸）',
        right: '到达右端（越过微管末端继续延伸）',
        both: '到达两端',
        none: '保持在微管范围内',
      },
      timeEdge: {
        first: '到达第一帧（可能在记录开始前就已开始）',
        last: '到达最后一帧（可能在记录结束后仍在继续）',
        both: '到达第一帧和最后一帧',
        none: '在记录期间开始并结束',
      },
      noBlobs: '未检测到移动粒子',
      velocityFailed: '速度检测失败。',
      filteredHidden: '已隐藏 {{count}} 条低于 0.01 µm/s 的非进行性轨迹。',
      dimHidden: '已隐藏 {{count}} 条低于背景之上 {{threshold}} 个单位的轨迹。',
      unmeasuredKept: '有 {{count}} 条轨迹无法测量，强度阈值未对其生效。',
      downloadTracks: '速度 CSV',
      uncalibrated: '无像素尺寸/帧间隔校准——速度以 px/帧 显示。',
    },
    channels: {
      toggleVisibility: '切换通道可见性',
      editColor: '编辑颜色',
      opacity: '通道不透明度',
      renameHint: '双击重命名',
      renameFailed: '重命名失败',
      renameTooLong: '名称太长（最多 128 个字符）',
      colorDialog: {
        title: '通道颜色：',
        description: '选择此通道如何为合成叠加层着色。白色保持底层灰度不变。',
        customLabel: '自定义',
      },
    },
    windowLevel: {
      title: '显示',
      channel: '通道',
      min: '最小值',
      max: '最大值',
      brightness: '亮度',
      contrast: '对比度',
      reset: '重置',
      histogram: '直方图',
      auto: '自动',
      autoHint:
        '按当前帧设置最小值和最大值，与 ImageJ 的“自动”相同。再次点击会饱和更多像素。',
      smooth: '平滑图像',
      smoothHint:
        '放大时混合相邻像素。关闭后，图像的每个像素显示为边缘清晰的方块。',
    },
    frameNavigation: {
      frame: '帧',
      play: '播放',
      pause: '暂停',
      buffering: '缓冲中…',
    },
  },

  folders: {
    folder: '文件夹',
    home: '主页',
    newFolder: '新建文件夹',
    createFolder: '创建文件夹',
    create: '创建',
    folderName: '文件夹名称',
    folderNamePlaceholder: '例如：实验 A',
    rename: '重命名',
    renameFolder: '重命名文件夹',
    deleteFolder: '删除文件夹',
    deleteFolderConfirm:
      '删除文件夹"{{name}}"?将永久删除 {{projects}} 个项目和 {{subfolders}} 个子文件夹。{{shared}} 个共享项目将返回根目录。',
    moveTo: '移动到…',
    moveToRoot: '根目录(无文件夹)',
    openFolder: '打开文件夹 {{name}}',
    empty: '空文件夹',
    created: '文件夹已创建',
    renamed: '文件夹已重命名',
    deleted: '文件夹已删除',
    moved: '已成功移动',
    moveSkipped: '已跳过移动 — 无该项目访问权限',
    movePartial: '已移动 {{moved}} 个项目;{{skipped}} 个已跳过(无访问权限)',
    moveAllSkipped: '{{count}} 个项目已跳过 — 无访问权限',
    deletePartial:
      '已删除 {{deleted}} 个项目;{{failed}} 个失败。文件夹已保留,请重试。',
    duplicateName: '此处已存在同名文件夹',
    cannotMoveIntoSelf: '无法将文件夹移动到自身或其子文件夹中',
  },
  automatedEssays: {
    rerun: '重新运行',
    rerunHint:
      '使用服务器上已有的文件重新运行该文件夹，无需重新上传。上传的文件在每次运行后保留 30 天；只要有已记录的通道或孔位尚未测量，或有通道没有角色，就会一直保留。',
    rerunStarted: '任务已重新排队。',
    rerunFailed: '无法重新启动任务。',
    rerunNotMeasurable: '此文件夹无法测量，因此未运行任何内容；原因见其卡片。',
    rerunUnavailable:
      '分析服务暂时无法读取该文件夹，因此未启动任何内容，任务保持不变。请稍后重试。',
    rerunInputGone:
      '上传的文件已不再保存，因此无法重新运行此文件夹。请重新上传以进行测量。',
    rerunConfirm: '要重新运行该文件夹吗？将使用服务器上已存储的文件。',
    rerunConfirmReplace:
      '要重新运行该文件夹吗？当前结果将被替换 — 如需保留请先下载。',
    navLabel: '自动检测分析',
    title: '自动检测分析',
    subtitle: '上传包含 .nd2 孔位记录的文件夹，测量每个孔位的微管长度和强度。',
    dragFolder: '将包含 .nd2 孔位的文件夹拖到此处',
    dropHere: '放下文件夹以添加',
    selectFolder: '选择文件夹',
    onlyNd2: '仅处理 .nd2 孔位记录。',
    filesSelected: '已选择 {{count}} 个 .nd2 文件',
    clear: '清除',
    uploadAndProcess: '上传并处理',
    flatField: '校正不均匀照明（平场校正）',
    flatFieldHint:
      '根据该通道的溶液图像测量视野中各点的照明强度，并用该照明分布去除扣除背景后的强度，使角落中的微管与中心的微管读数一致。原始强度列保持不变；没有溶液图像的通道不做校正。',
    uploading: '上传中… {{percent}}%',
    jobStarted: '上传完成 — 已开始处理',
    uploadFailed: '上传失败',
    downloadFailed: '无法开始下载',
    yourRuns: '您的任务',
    noRuns: '暂无任务。上传文件夹即可开始。',
    fileCount: '{{count}} 个文件',
    mtCount: '{{count}} 条微管',
    deviceDegraded: 'CPU（GPU 不可用）',
    deviceDegradedHint:
      '此次运行本应使用 GPU，但无法访问，因此在 CPU 上运行，耗时长得多。请报告此问题。',
    deviceBusy: 'CPU（GPU 繁忙）',
    deviceBusyHint:
      '共享 GPU 在整个等待期间都处于繁忙状态，因此本次运行在 CPU 上完成，耗时更长。这不是故障，无需报告。',
    download: '下载',
    delete: '删除',
    deleteConfirm: '要删除此任务及其上传的文件吗？此操作无法撤销。',
    deleteConfirmKept:
      '此任务有已记录的通道或孔位未被测量，这些文件是它们唯一的副本。',
    deleteConfirmZip: '结果 ZIP 也会被删除；如需保留，请先下载。',
    deleteFailed: '无法删除该任务',
    noNd2Found: '该文件夹中未找到 .nd2 记录',
    someIgnored: '使用 {{total}} 个文件中的 {{kept}} 个（仅处理 .nd2）',
    tooManyFiles:
      '已选择 {{count}} 个文件，但一次最多只能上传 {{max}} 个。请分批上传该文件夹。',
    answerChannels: '回答',
    awaitingChannels:
      '此文件夹需要先回答有关其通道的问题才能测量。在您回答之前不会运行任何内容。',
    stoppedForChannels:
      '此运行已停止，因为该文件夹需要回答有关其通道的问题。回答后即可运行；已上传的文件仍在保存。',
    channelsAsked: '上传完成——请回答有关该文件夹通道的问题以开始运行。',
    notMeasurable: '上传完成，但此文件夹无法测量；其卡片会说明原因。',
    channelsPending:
      '上传完成——服务器暂时无法读取该文件夹的通道。它会继续尝试，然后自动开始运行，或在任务卡片上向您提问。',
    awaitingChannelsPending:
      '正在等待服务器读取该文件夹的通道。之后运行会自动开始，或在此处向您提问。',
    channelsChanged:
      '自上次运行以来，有关此文件夹的问题已发生变化（分析已更新）。请回答新的问题以再次运行；在您回答之前不会运行任何内容。',
    rerunChannelsAsked:
      '未启动任何内容：该文件夹现在需要回答有关其通道的问题。回答后即可再次运行。',
    notice: {
      unmeasured:
        '{{channel}} 已记录但未测量。原始文件会一直保留，直到您删除该任务。',
      noSolution:
        '{{channel}} 没有溶液通道：溶液列为空，因此无法对其强度进行不均匀照明校正。',
      focusUncalibrated: '{{channel}}：此通道的对焦检查未经校准，仅提供评分。',
      saturated: '{{channel}}：微管下方 {{p}} % 的像素已饱和。',
      noMicrotubules: '没有微管的孔位（{{count}}）：{{wells}}。',
      layoutRefused:
        '没有角色的通道（{{count}}）：{{channels}}。必须先指定角色，才能测量此文件夹。未进行任何测量；原始文件已保留。',
      mainChannel:
        'results.csv 包含 {{channel}}（{{rule}}）。其他每个测量通道都有各自的表格。',
      wellsNotMeasured:
        '未测量（{{reason}}）：{{wells}}。原始文件会一直保留，直到您删除该任务。',
      flatField:
        '{{channel}}：已根据 {{solution}} 校正不均匀照明（图像数：{{count}}，角落亮度为中心的 {{corner}} %，分布 {{profile}}）。',
      flatNotApplied: '{{channel}}：强度未进行不均匀照明校正，{{reason}}。',
      wellsSkipped: '按您的回答未测量的孔（{{count}}）：{{wells}}。',
      answerNoLongerApplies:
        '先前的一个回答未被使用，因为该文件夹已不再提出这个问题：{{reason}}。',
    },
    noticeRule: {
      lowestWavelength: '最低波长，未经询问自动选择',
      answer: '您的选择',
      memory: '沿用之前文件夹的设置',
      onlyMeasurable: '被测孔中唯一具有的测量通道',
    },
    wellReason: {
      recordedTwice: '录制了两次，且无人选择以哪次录制为准',
      missingPart: '缺少其他孔位都有的 {{channels}}',
      filesDoNotFit: '这些文件无法组成一次录制，或位置、图像尺寸不同',
      untimed:
        '录制了多次，且无法按采集时间配对这些文件（{{files}} 中没有可用的时间）',
      framesDiffer: '所测通道的帧数不同',
      unreadable: '有文件无法读取，或这些文件显示的不是同一视野',
      segmentationFailed: '所有位置的分割均失败',
      other: '其他原因',
    },
    flatReason: {
      noSolution: '没有溶液通道',
      weakSolution:
        '溶液图像太暗，无法得到可靠的分布：相机偏置的微小误差就会使其失真',
      badFit: '溶液图像无法得到可用的照明分布',
      notSmooth: '溶液图像不平滑（气泡、边缘或杂质）',
      saturated: '溶液图像已饱和（过曝）',
      offsetMismatch: '溶液图像是在不同的相机设置下采集的',
      otherLine: '为其选择的溶液通道未标明相同的激光谱线',
      other: '溶液图像无法使用',
    },
    answerReason: {
      roleByRule: '{{target}} 的角色，回答“{{answer}}”；现在由规则确定',
      oneMainChannel:
        '主通道，回答“{{answer}}”；现在被测孔中唯一的测量通道是 {{main}}',
      partnerByRule:
        '{{target}} 的溶液通道，回答“{{answer}}”；规则现在将其与 {{solution}} 配对',
      noPartner:
        '{{target}} 的溶液通道，回答“{{answer}}”；按规则现在没有溶液通道',
      notMeasured:
        '{{target}} 的溶液通道，回答“{{answer}}”；{{target}} 已不再测量',
      wellComplete:
        '孔 {{target}}，回答“{{answer}}”；它不再缺少本次运行读取的通道，因此不会被跳过',
      wellRefused:
        '孔 {{target}}，回答“{{answer}}”；该孔无法测量（见未测量孔的说明）',
      notAsked: '{{question}} {{target}}，回答“{{answer}}”',
    },
    channels: {
      title: '{{name}} 的通道',
      titleUnnamed: '已上传文件夹的通道',
      intro:
        '请回答以下有关文件夹通道的问题。没有待回答的问题后运行即开始；在此之前不会测量任何内容。',
      nextRound: '您的回答解决了之前的问题；以下问题由此而来。',
      loading: '正在读取文件夹…',
      colChannel: '通道',
      colRole: '角色',
      roleOpen: '待回答',
      role: {
        trace: '追踪（在其上识别微管）',
        measure: '测量（微管下方的强度）',
        solution: '溶液（溶液中的信号）',
        skip: '跳过（不使用）',
      },
      by: {
        rule: '依据名称',
        user: '您的回答',
        memory: '已记住',
        default: '默认',
      },
      reason: {
        unknown: '名称无法说明它是什么',
        two_roles: '名称包含多个角色',
        conflict_config: '名称与光学配置不一致',
        conflict_light: '名称与光路不一致',
        conflict_wavelength: '名称与激发波长不一致',
        two_trace: '不止一个通道看起来像追踪通道',
        no_trace: '没有通道被识别为追踪通道',
        twice_in_file: '它在同一文件中被记录了两次，因此只能跳过',
        only_refused_wells:
          '只有文件无法读取或无法组成同一次记录的孔包含它，没有被测量的孔有它，因此只能跳过',
        other: '其角色不明确',
      },
      q1: '{{name}} 是什么？',
      q2: '哪个通道写入 results.csv？其他每个测量通道各有自己的表。',
      q3: '哪个溶液通道属于 {{channel}}？',
      q3None: '无（溶液列留空）',
      q5: '孔 {{well}} 被记录了不止一次。以哪次记录为准？',
      q5Recording: '记录 {{n}}',
      q5Both: '两者',
      q5Detail: '{{time}} · 位置数：{{positions}} · {{files}}',
      timeUnknown: '未记录时间',
      q6: '孔 {{well}} 缺少 {{channels}}。',
      q6Measure: '测量现有的部分',
      q6Skip: '不测量该孔',
      q6TraceMissing: '该孔没有用于寻找微管的通道，只能不测量。',
      q6MainMissing:
        '该孔缺少主通道 {{channel}}（即 results.csv 中的通道），只能不测量。',
      allWells: '全部 {{count}} 个孔：',
      suggested: {
        lowestWavelength: '建议：最短波长',
        noSolution: '建议：无溶液通道',
        other: '建议',
      },
      submit: '提交回答',
      later: '稍后回答',
      started: '回答已保存——运行已开始。',
      invalid: '这些回答与此文件夹不符：',
      failed: '回答未能保存。请重试。',
      unavailable: '目前无法读取该文件夹。请稍后重试；任务会继续等待。',
      inputGone: '已上传的文件已不再保存，因此无法回答这些问题。',
      changed: '此任务已发生变化。请关闭此窗口后重新打开。',
      questionsChanged:
        '自提问以来，有关此文件夹的问题已发生变化（分析已更新）。请回答新的问题：',
      nothingToAsk:
        '运行因通道问题而停止，但重新读取后该文件夹没有提出任何问题。请重新运行：运行会重新读取该文件夹。',
      answersIgnored:
        '分析服务在没有您的回答的情况下接收了运行（它早于通道问题），因此任务被标记为失败。请在服务更新后重新运行。',
      startedNoQuestions:
        '服务器已读取该文件夹的通道：无需回答任何问题，运行已开始。',
    },
    error: {
      emptyOutput:
        '任务已结束，但 results.csv 中没有任何测量结果，因此没有打包任何内容。请重新运行 — 上传的文件仍保存在服务器上。',
      channelsExpired:
        '在该文件夹已上传的文件过期之前，没有人回答有关其通道的问题，这些文件已被删除。如需测量，请重新上传该文件夹。',
      channelsUnread:
        '服务器在 6 小时内都无法读取此文件夹的通道，因此没有运行任何内容。请使用「重新运行」再试一次；已上传的文件仍在保存。',
      answersIgnored:
        '分析服务在没有您关于通道的回答的情况下接收了此运行（它早于这些问题），因此其结果不予使用。请在服务更新后重新运行。',
    },
    status: {
      queued: '排队中',
      running: '处理中',
      completed: '已完成',
      failed: '失败',
      awaiting_channels: '等待回答',
      readingChannels: '正在读取通道',
    },
  },
  kymographEditor: {
    openFromVideoEditor: '时空图',
    viewer: {
      panHint: '滚轮缩放 · 拖动空白处（选择工具）或按住中键拖动以平移',
    },
    source: {
      auto: '自动',
      edited: '已编辑',
      manual: '手动',
    },
    overlay: {
      trajectoryTitle: '轨迹 {{n}}（{{source}}）',
      changedFrame: '微管在此帧发生了变化',
      extendFromEnd: '单击以从此端点延长轨迹',
    },
    metrics: {
      title: '测量结果',
      colSource: '来源',
      pending: '正在更新…',
      unmeasured: '未测量：位于当前帧上的点少于 2 个。',
      empty: '此时空图上没有轨迹。',
    },
    trackList: {
      empty:
        '此视频没有已跟踪的微管。在视频编辑器中对折线使用“显示时空图”，可查看未跟踪的折线。',
      edited: '已编辑',
      needsReview: '需要复核',
      frames: '帧 {{first}}–{{last}}',
      untracked: '未跟踪的折线 · 第 {{frame}} 帧',
      untrackedNoFrame: '未跟踪的折线',
      orphansTitle: '孤立的编辑',
      orphansHint:
        '视频重新跟踪后，这些已保存的轨迹失去了所属的微管。请将它们关联到当前打开的微管，或将其删除。它们不会被导出。',
      orphanSummary: '{{channel}} · 轨迹：{{count}} · 起始帧 {{frame}}',
      orphanSummaryFrameDeleted: '{{channel}} · 轨迹：{{count}} · 起始帧已删除',
      attachHere: '关联到 {{label}}',
      attachBlocked: '{{label}} 在 {{channel}} 上已有保存的轨迹',
      attachDirty: '请先保存或撤销您的更改',
      attachPending:
        '视频仍在分割或跟踪中。这些轨迹可能会自行回到所属的微管。完成后即可关联；届时请重新加载此页面。',
      delete: '删除',
      confirmDeleteTitle: '删除这些孤立的轨迹？',
      confirmDeleteBody: '它们将对本项目中的所有人删除。此操作无法撤销。',
    },
    unsaved: {
      title: '保存轨迹更改？',
      description:
        '此时空图上的轨迹有未保存的更改。如果不保存就继续，这些更改将会丢失。',
      saveAndContinue: '保存并继续',
      discard: '放弃更改',
    },
    conflict: {
      title: '其他人更改了这些轨迹',
      body: '在您打开此时空图后，另一位用户保存了它。请重新加载以查看其版本；您在此处未保存的更改将被放弃。',
      geometryTitle: '视频中的微管已发生变化',
      geometryBody:
        '加载此时空图后，视频中的微管发生了变化。请重新加载以查看当前时空图；您在此处未保存的更改将被放弃。',
      keepEditing: '继续编辑',
      reload: '重新加载',
      leftBehind: '您在离开该时空图之前所做的最后一次轨迹更改未能保存。',
      existsTitle: '此微管已有保存的轨迹',
      existsBody:
        '请将孤立的轨迹关联到在此通道上没有轨迹的微管，或先删除其中一组。',
      orphanTitle: '这些孤立的轨迹已更改',
      orphanBody:
        '在此页面列出它们之后，有人更改或删除了它们，或者它们已回到其微管。重新加载列表以查看其当前状态；此处打开的时空图会保留其更改。',
      orphanHoldsTrack:
        '此微管在该通道上较早的编辑列在“孤立的编辑”中。请将其关联到此处（先撤销您的更改）或删除，然后重试。您未保存的更改仍会保留。',
      orphanedMeanwhile:
        '未接受：视频中已没有与这些轨迹匹配的微管，因此它们已移至“孤立的编辑”。请在那里将其关联到某个微管，或将其删除。',
    },
    shortcuts: {
      categories: {
        tools: '工具',
        edit: '编辑',
        view: '视图',
        navigation: '导航',
      },
      select: '选择轨迹和顶点',
      draw: '绘制轨迹：单击添加点，双击或按 Enter 完成。从所选轨迹的端点开始即可延长该轨迹',
      split: '拆分：先单击轨迹，再单击穿过它的线段的两个端点',
      merge: '合并：先单击一条轨迹上的点，再单击另一条',
      deleteTrajectory: '删除选中的轨迹',
      deleteVertex: '删除顶点',
      insertVertex: '在选中的轨迹上插入顶点',
      undo: '撤销',
      redo: '重做',
      save: '保存',
      prevTrack: '上一根微管',
      nextTrack: '下一根微管',
      finishDraft: '完成正在绘制的轨迹或延长',
      cancel: '取消绘制、合并或切割',
      rightClickVertex: '右键单击顶点',
      shiftClickSegment: 'Shift+单击线段',
      deleteTool: '删除工具：单击轨迹即可删除',
      cycleTools: '下一个工具',
      cycleToolsBack: '上一个工具',
      zoomIn: '放大',
      zoomOut: '缩小',
      fit: '适应窗口',
      toggleTrajectories: '显示或隐藏轨迹',
      help: '显示键盘快捷键',
      footerNote:
        '在时空图编辑器中、未在输入框内输入且未在展开的列表中选择时，这些快捷键可用。',
    },
    rail: {
      select: '选择',
      draw: '绘制轨迹',
      split: '拆分',
      merge: '合并',
      delete: '删除轨迹',
    },
    sidebar: {
      trajectories: '轨迹',
    },
    trajectories: {
      hide: '隐藏轨迹',
      show: '显示轨迹',
      hiddenNote:
        '轨迹已隐藏。按 {{key}} 或点击眼睛图标即可重新显示；选择工具时也会显示。在此之前，Delete 键、撤销和重做均不可用。',
      historyHidden: '显示轨迹后即可撤销或重做',
    },
    display: {
      autoHint:
        '按此时空图设置最小值和最大值，与 ImageJ 的“自动”相同。再次点击会饱和更多像素。',
      windowUnavailable:
        '最小值和最大值需要时空图的原始强度，而此服务器尚未提供。亮度和对比度仍然有效。',
      windowFailed:
        '无法读取此时空图的原始强度，因此最小值和最大值不可用。亮度和对比度仍然有效。',
    },
    modeInstructions: {
      select: {
        select: '单击轨迹即可选中；拖动其点即可移动',
        vertices: '按住 Shift 单击所选轨迹可添加点；右键单击点可删除',
      },
      draw: {
        start: '单击放置第一个点',
        extend: '或单击所选轨迹的端点，从该处延长它',
        next: '单击添加点',
        finish: '双击或按 Enter 完成；按 Esc 取消',
      },
      split: {
        select: '1. 单击轨迹将其选中',
        first: '2. 单击切割线的起点',
        second: '3. 单击终点：轨迹将在线段与其相交处拆分',
        cancel: '按 Esc 后退一步',
      },
      merge: {
        first: '1. 单击一条轨迹上的点',
        second:
          '2. 单击另一条轨迹上的点：较早的轨迹保留到其点为止，较晚的从其点开始',
        cancel: '按 Esc 取消',
      },
      delete: {
        click: '单击轨迹即可删除',
        undo: '按 Ctrl+Z 可恢复',
      },
    },
    statusBar: {
      trajectories: '轨迹：',
      points: '点：',
      selected: '已选：',
      hidden: '轨迹已隐藏',
    },
    header: {
      backToProject: '返回项目',
      videoEditor: '视频编辑器',
      previousTrack: '上一根微管',
      nextTrack: '下一根微管',
      previous: '上一根',
      next: '下一根',
      position: '第 {{current}} 根微管，共 {{total}} 根',
      goToTrack: '跳转到微管（1–{{total}}）',
      saved: '已保存',
      unsaved: '有未保存的更改',
      saving: '正在保存…',
      readOnly: '只读：未跟踪的折线',
      save: '保存',
      undo: '撤销',
      redo: '重做',
      revert: '恢复为自动检测',
      revertTitle: '恢复为自动检测？',
      revertBody:
        '这将为项目中的所有人删除此微管在此通道上已保存的轨迹，并丢弃此处未保存的更改。时空图将恢复为自动检测。',
      redetect: '重新检测',
      redetectTitle: '用新的自动检测替换这些轨迹？',
      redetectBody: '此时空图上的所有轨迹都将被替换。您可以按 Ctrl+Z 撤销。',
      redetecting: '正在检测…',
      detection: '检测',
      minIntensityRedetect: '仅在重新检测时生效。',
      tools: '轨迹工具',
      downloadMatrix: '强度 CSV',
      downloadTracksMeasuring: '轨迹重新测量完成后即可下载',
    },
    page: {
      loading: '正在加载微管…',
      loadFailed: '无法加载此视频的微管。',
      channelCoverage: '该通道在视频的部分帧上没有图像，因此没有时空图。',
      trackGone: '该微管已不在视频中（视频已重新跟踪）。',
      saved: '轨迹已保存',
      saveFailed: '保存失败。您的更改仍保留在此。',
      transientBanner:
        '此折线未跨帧跟踪。您可以查看其时空图，但无法保存其轨迹。',
      pointsDropped: '已从轨迹中移除位于已删除帧上的点（帧数：{{count}}）。',
    },
    review: {
      banner:
        '自保存这些轨迹以来发生变化的帧：{{count}}。请检查它们，然后点击“接受”。保存也会将其标记为已检查。',
      accept: '接受',
      acceptDisabled: '请先保存或撤销您的更改',
      acceptWaitsForImage: '请等待时空图图像更新完成',
      accepted: '已标记为已检查',
    },
    refusal: {
      min_vertices: '轨迹至少需要 2 个点。',
      not_increasing: '每个点在时间上必须晚于前一个点。',
      not_earlier: '延长轨迹起点时，每个点在时间上必须早于前一个点。',
      duplicate_row: '此帧上已有一个点。',
      outside_span: '请按住 Shift 在所选轨迹的两个点之间单击。',
      too_many_points: '此轨迹的点数已达上限（{{max}}）。',
      too_many_trajectories: '此时空图的轨迹数已达上限（{{max}}）。',
      same_time_index: '无法连接同一帧上的两个点。',
      endpoint: '无法在轨迹的端点处拆分。',
      no_crossing: '该线段未穿过所选轨迹。请在轨迹两侧各单击一个点。',
      not_found: '该轨迹已不存在。',
      piece_dropped: '已移除一段少于 2 个点的片段。',
    },
  },
  segmenter: {
    dashboard: {
      title: '分割器',
      subtitle: '基于少样本自训练的多边形标注数据集',
      newDataset: '新建数据集',
      noDatasets: '暂无数据集。',
      createFirst: '创建第一个数据集',
      deleteDataset: '删除数据集',
      imageCount: '{{count}} 张图片',
      createDialogTitle: '新建数据集',
      createDialogDescription:
        '数据集用于归类待标注的图片，您可以使用自定义类别为其添加标注。',
      nameLabel: '数据集名称',
      namePlaceholder: '例如：细胞核 — 第 1 轮',
      creating: '创建中…',
      create: '创建',
      deleteConfirmTitle: '删除数据集？',
      deleteConfirmDescription:
        '此操作将永久删除“{{name}}”及其所有图片、类别和标注，且无法撤销。',
      cancel: '取消',
      deleting: '删除中…',
      delete: '删除',
      loadFailed: '无法加载数据集',
      created: '数据集已创建',
      createFailed: '无法创建数据集',
      deleted: '数据集已删除',
      deleteFailed: '无法删除数据集',
    },
    datasetDetail: {
      backLabel: '返回数据集列表',
      loading: '加载中…',
      imageCount: '{{count}} 张图片',
      noImages: '暂无图片。请将图片拖放到上方以开始。',
      annotated: '已标注',
      deleteImage: '删除图片',
      deleteConfirmTitle: '删除图片？',
      deleteConfirmDescription:
        '此操作将永久删除“{{name}}”及其标注，且无法撤销。',
      cancel: '取消',
      deleting: '删除中…',
      delete: '删除',
      loadFailed: '无法加载数据集',
      deleteFailed: '无法删除图片',
    },
    upload: {
      skippedVideo: '已跳过 {{count}} 个文件 — 分割器仅支持静态图片',
      success: '已上传 {{count}} 张图片',
      partialFail:
        '已上传 {{uploaded}} 张，{{failed}} 张失败 — 请检查格式或大小',
      failed: '上传失败',
    },
    classes: {
      panelTitle: '类别',
      newClass: '新建类别',
      loading: '正在加载类别…',
      empty: '暂无类别。创建一个类别即可开始标注。',
      renameLabel: '重命名类别',
      deleteLabel: '删除类别',
      unclassified: '未分类',
      unknown: '未知类别',
      activeClass: '当前类别',
      pickerEmpty: '暂无类别 — 请先创建一个类别再开始绘制。',
      dialogTitleCreate: '新建类别',
      dialogTitleRename: '重命名类别',
      dialogDescription: '为该类别设置名称和颜色，用于绘制其多边形。',
      nameLabel: '类别名称',
      namePlaceholder: '例如：细胞核',
      colorLabel: '颜色',
      cancel: '取消',
      create: '创建',
      save: '保存',
      loadFailed: '无法加载类别',
      createFailed: '无法创建类别',
      nameClash: '已存在同名类别',
      renameFailed: '无法重命名类别',
      deleteFailed: '无法删除类别',
    },
    editor: {
      missingRouteParams: '路由中缺少数据集或图片 ID。',
      back: '返回',
      selectMode: '选择',
      drawPolygon: '绘制多边形',
      editVertices: '编辑顶点',
      deletePolygon: '删除多边形',
      undo: '撤销',
      redo: '重做',
      zoomOut: '缩小',
      zoomIn: '放大',
      resetView: '重置视图',
      save: '保存',
      saveUnsaved: '保存*',
      saved: '标注已保存',
      saveFailed: '无法保存标注',
      loadFailed: '无法加载标注',
      saveDisabledLoadError:
        '在此图片的标注成功加载之前，保存功能已禁用，以避免用空标注覆盖您已保存的工作。',
      retry: '重试',
      imageLoadFailed: '无法加载图片',
      imageAlt: '待标注图片',
      minVertices: '多边形至少需要 3 个点',
    },
    polygonList: {
      title: '多边形（{{count}}）',
      empty: '暂无多边形。切换到“绘制多边形”并点击图片即可添加。',
      instance: '实例 {{id}}',
      points: '{{count}} 个点',
      changeClass: '更改类别',
      delete: '删除多边形',
    },
  },
  kymographProject: {
    view: { label: '显示', frames: '帧', kymographs: '时空图' },
    channel: '通道',
    loading: '正在加载时空图…',
    section: {
      frames: '帧数：{{count}}',
      microtubules: '微管：{{count}}',
      microtubulesUnknown: '微管：–',
      edited: '已编辑：{{count}}',
      needsReview: '需要复核：{{count}}',
      channelMissing: '此视频没有 {{channel}} 通道；显示的是 {{fallback}}。',
      empty: '此视频没有已跟踪的微管。',
      loadFailed: '无法加载此视频的微管。',
      retry: '重试',
      showMore: '显示更多（{{count}}）',
    },
    card: {
      open: '在时空图编辑器中打开 {{label}}',
      pending: '正在生成…',
      unavailable: '无预览',
      edited: '已编辑',
      needsReview: '需要复核',
    },
  },
  videoTracking: {
    panelTitle: '跨帧追踪',
    state: {
      pending: '等待中',
      running: '进行中',
      failed: '失败',
    },
    exportsWait:
      '导出这些视频时会等待其追踪完成，以便包含 trackId（以及微管的生长速率）。',
    failedHint:
      '追踪失败的视频没有 trackId（也没有微管的生长速率）。重新分割其中任意一帧即可重新追踪。',
    doneToast: '{{name}} 的追踪已完成',
    failedToast: '{{name}} 的追踪失败：该视频没有 trackId',
    exportWaitStatus: '正在等待 {{videos}} 的追踪完成…',
    exportNoticeRunning:
      '{{videos}} 的追踪尚未完成。导出会等待其完成，以便包含 trackId（以及微管的生长速率）。',
    exportNoticeFailed:
      '{{videos}} 的追踪失败：这些视频导出时不含 trackId（也不含微管的生长速率）。',
    exportFailedToast: '由于追踪失败，以下视频导出时不含 trackId：{{videos}}',
  },
  admin: {
    navLabel: '管理',
    usersTitle: '已注册用户',
    usersDescription:
      '选择一位用户以其身份登录，用于调试和技术支持。每次会话都会记录到审计日志中。',
    searchPlaceholder: '按邮箱或用户名搜索',
    columnUsername: '用户名',
    columnProjects: '项目',
    columnRegistered: '注册时间',
    badgeAdmin: '管理员',
    logInAs: '以此身份登录',
    cannotImpersonateSelf: '这是您自己的账户。',
    cannotImpersonateAdmin: '无法以其他管理员身份登录。',
    impersonateFailed: '无法以该用户身份登录。',
    loadUsersFailed: '无法加载用户列表。',
    moduleToggleFailed: '无法更改模块访问权限。',
    noUsersFound: '没有符合此搜索条件的用户。',
    pageOf: '第 {{page}} 页，共 {{total}} 页',
    nextPage: '下一页',
    notAuthorizedTitle: '需要管理员权限',
    notAuthorizedDescription: '此页面仅对平台管理员开放。',
    impersonationBannerTitle: '技术支持会话。',
    impersonationBannerViewing: '您正在查看以下账户',
    impersonationBannerSignedInAs: '— 当前登录身份为',
    returnToUserList: '返回用户列表',
    stopImpersonationFailed: '无法结束技术支持会话。',
  },
};
