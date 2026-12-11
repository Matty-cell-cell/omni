/**
 * The icons OMNI uses, loaded one by one so unused icons stay out of the bundle.
 * Phosphor (MIT). Regular weight by default; fill for active states.
 *
 * They are required rather than imported because the package only exposes its TypeScript
 * sources for single icons, and those don't type-check against the current react-native-svg.
 * The public `Icon` type from the package's compiled typings keeps call sites checked.
 */
import type { Icon } from 'phosphor-react-native';

/* eslint-disable @typescript-eslint/no-require-imports */
declare const require: (id: string) => Record<string, Icon>;

const HouseIcon = require('phosphor-react-native/src/icons/House').HouseIcon!;
const ChatsCircleIcon = require('phosphor-react-native/src/icons/ChatsCircle').ChatsCircleIcon!;
const CompassIcon = require('phosphor-react-native/src/icons/Compass').CompassIcon!;
const BellIcon = require('phosphor-react-native/src/icons/Bell').BellIcon!;
const BellSlashIcon = require('phosphor-react-native/src/icons/BellSlash').BellSlashIcon!;
const BellSimpleIcon = require('phosphor-react-native/src/icons/BellSimple').BellSimpleIcon!;
const UserCircleIcon = require('phosphor-react-native/src/icons/UserCircle').UserCircleIcon!;
const UserIcon = require('phosphor-react-native/src/icons/User').UserIcon!;
const UsersIcon = require('phosphor-react-native/src/icons/Users').UsersIcon!;
const UsersThreeIcon = require('phosphor-react-native/src/icons/UsersThree').UsersThreeIcon!;
const UserPlusIcon = require('phosphor-react-native/src/icons/UserPlus').UserPlusIcon!;
const UserMinusIcon = require('phosphor-react-native/src/icons/UserMinus').UserMinusIcon!;
const UserGearIcon = require('phosphor-react-native/src/icons/UserGear').UserGearIcon!;
const HashIcon = require('phosphor-react-native/src/icons/Hash').HashIcon!;
const SpeakerHighIcon = require('phosphor-react-native/src/icons/SpeakerHigh').SpeakerHighIcon!;
const SpeakerSlashIcon = require('phosphor-react-native/src/icons/SpeakerSlash').SpeakerSlashIcon!;
const MegaphoneIcon = require('phosphor-react-native/src/icons/Megaphone').MegaphoneIcon!;
const ChatsTeardropIcon = require('phosphor-react-native/src/icons/ChatsTeardrop').ChatsTeardropIcon!;
const ImagesIcon = require('phosphor-react-native/src/icons/Images').ImagesIcon!;
const ImageIcon = require('phosphor-react-native/src/icons/Image').ImageIcon!;
const MicrophoneIcon = require('phosphor-react-native/src/icons/Microphone').MicrophoneIcon!;
const MicrophoneSlashIcon = require('phosphor-react-native/src/icons/MicrophoneSlash').MicrophoneSlashIcon!;
const HeadphonesIcon = require('phosphor-react-native/src/icons/Headphones').HeadphonesIcon!;
const PhoneIcon = require('phosphor-react-native/src/icons/Phone').PhoneIcon!;
const PhoneDisconnectIcon = require('phosphor-react-native/src/icons/PhoneDisconnect').PhoneDisconnectIcon!;
const PhoneIncomingIcon = require('phosphor-react-native/src/icons/PhoneIncoming').PhoneIncomingIcon!;
const PhoneXIcon = require('phosphor-react-native/src/icons/PhoneX').PhoneXIcon!;
const VideoCameraIcon = require('phosphor-react-native/src/icons/VideoCamera').VideoCameraIcon!;
const VideoCameraSlashIcon = require('phosphor-react-native/src/icons/VideoCameraSlash').VideoCameraSlashIcon!;
const ScreencastIcon = require('phosphor-react-native/src/icons/Screencast').ScreencastIcon!;
const MonitorIcon = require('phosphor-react-native/src/icons/Monitor').MonitorIcon!;
const GearIcon = require('phosphor-react-native/src/icons/Gear').GearIcon!;
const MagnifyingGlassIcon = require('phosphor-react-native/src/icons/MagnifyingGlass').MagnifyingGlassIcon!;
const PlusIcon = require('phosphor-react-native/src/icons/Plus').PlusIcon!;
const AtIcon = require('phosphor-react-native/src/icons/At').AtIcon!;
const ArrowBendUpLeftIcon = require('phosphor-react-native/src/icons/ArrowBendUpLeft').ArrowBendUpLeftIcon!;
const SmileyIcon = require('phosphor-react-native/src/icons/Smiley').SmileyIcon!;
const PushPinIcon = require('phosphor-react-native/src/icons/PushPin').PushPinIcon!;
const TrashIcon = require('phosphor-react-native/src/icons/Trash').TrashIcon!;
const PencilSimpleIcon = require('phosphor-react-native/src/icons/PencilSimple').PencilSimpleIcon!;
const CopyIcon = require('phosphor-react-native/src/icons/Copy').CopyIcon!;
const FlagIcon = require('phosphor-react-native/src/icons/Flag').FlagIcon!;
const DotsThreeVerticalIcon = require('phosphor-react-native/src/icons/DotsThreeVertical').DotsThreeVerticalIcon!;
const DotsThreeIcon = require('phosphor-react-native/src/icons/DotsThree').DotsThreeIcon!;
const CaretDownIcon = require('phosphor-react-native/src/icons/CaretDown').CaretDownIcon!;
const CaretRightIcon = require('phosphor-react-native/src/icons/CaretRight').CaretRightIcon!;
const CaretLeftIcon = require('phosphor-react-native/src/icons/CaretLeft').CaretLeftIcon!;
const CaretUpIcon = require('phosphor-react-native/src/icons/CaretUp').CaretUpIcon!;
const PaperclipIcon = require('phosphor-react-native/src/icons/Paperclip').PaperclipIcon!;
const PaperPlaneRightIcon = require('phosphor-react-native/src/icons/PaperPlaneRight').PaperPlaneRightIcon!;
const XIcon = require('phosphor-react-native/src/icons/X').XIcon!;
const CheckIcon = require('phosphor-react-native/src/icons/Check').CheckIcon!;
const CheckCircleIcon = require('phosphor-react-native/src/icons/CheckCircle').CheckCircleIcon!;
const LockIcon = require('phosphor-react-native/src/icons/Lock').LockIcon!;
const LockSimpleIcon = require('phosphor-react-native/src/icons/LockSimple').LockSimpleIcon!;
const ShieldCheckIcon = require('phosphor-react-native/src/icons/ShieldCheck').ShieldCheckIcon!;
const ShieldWarningIcon = require('phosphor-react-native/src/icons/ShieldWarning').ShieldWarningIcon!;
const ShieldIcon = require('phosphor-react-native/src/icons/Shield').ShieldIcon!;
const ProhibitIcon = require('phosphor-react-native/src/icons/Prohibit').ProhibitIcon!;
const SignOutIcon = require('phosphor-react-native/src/icons/SignOut').SignOutIcon!;
const SignInIcon = require('phosphor-react-native/src/icons/SignIn').SignInIcon!;
const EyeIcon = require('phosphor-react-native/src/icons/Eye').EyeIcon!;
const EyeSlashIcon = require('phosphor-react-native/src/icons/EyeSlash').EyeSlashIcon!;
const FileIcon = require('phosphor-react-native/src/icons/File').FileIcon!;
const FileTextIcon = require('phosphor-react-native/src/icons/FileText').FileTextIcon!;
const LinkIcon = require('phosphor-react-native/src/icons/Link').LinkIcon!;
const ArrowLeftIcon = require('phosphor-react-native/src/icons/ArrowLeft').ArrowLeftIcon!;
const ArrowRightIcon = require('phosphor-react-native/src/icons/ArrowRight').ArrowRightIcon!;
const ArrowUpIcon = require('phosphor-react-native/src/icons/ArrowUp').ArrowUpIcon!;
const ArrowDownIcon = require('phosphor-react-native/src/icons/ArrowDown').ArrowDownIcon!;
const ArrowSquareOutIcon = require('phosphor-react-native/src/icons/ArrowSquareOut').ArrowSquareOutIcon!;
const InfoIcon = require('phosphor-react-native/src/icons/Info').InfoIcon!;
const WarningIcon = require('phosphor-react-native/src/icons/Warning').WarningIcon!;
const CrownIcon = require('phosphor-react-native/src/icons/Crown').CrownIcon!;
const TagIcon = require('phosphor-react-native/src/icons/Tag').TagIcon!;
const ClockIcon = require('phosphor-react-native/src/icons/Clock').ClockIcon!;
const MoonIcon = require('phosphor-react-native/src/icons/Moon').MoonIcon!;
const PlayIcon = require('phosphor-react-native/src/icons/Play').PlayIcon!;
const PauseIcon = require('phosphor-react-native/src/icons/Pause').PauseIcon!;
const DownloadSimpleIcon = require('phosphor-react-native/src/icons/DownloadSimple').DownloadSimpleIcon!;
const EnvelopeIcon = require('phosphor-react-native/src/icons/Envelope').EnvelopeIcon!;
const KeyIcon = require('phosphor-react-native/src/icons/Key').KeyIcon!;
const DeviceMobileIcon = require('phosphor-react-native/src/icons/DeviceMobile').DeviceMobileIcon!;
const PaletteIcon = require('phosphor-react-native/src/icons/Palette').PaletteIcon!;
const TextAaIcon = require('phosphor-react-native/src/icons/TextAa').TextAaIcon!;
const WheelchairIcon = require('phosphor-react-native/src/icons/Wheelchair').WheelchairIcon!;
const GavelIcon = require('phosphor-react-native/src/icons/Gavel').GavelIcon!;
const HourglassIcon = require('phosphor-react-native/src/icons/Hourglass').HourglassIcon!;
const QuestionIcon = require('phosphor-react-native/src/icons/Question').QuestionIcon!;
const GlobeIcon = require('phosphor-react-native/src/icons/Globe').GlobeIcon!;
const SlidersIcon = require('phosphor-react-native/src/icons/Sliders').SlidersIcon!;
const ListBulletsIcon = require('phosphor-react-native/src/icons/ListBullets').ListBulletsIcon!;
const ClipboardTextIcon = require('phosphor-react-native/src/icons/ClipboardText').ClipboardTextIcon!;
const ArrowsDownUpIcon = require('phosphor-react-native/src/icons/ArrowsDownUp').ArrowsDownUpIcon!;
const WifiSlashIcon = require('phosphor-react-native/src/icons/WifiSlash').WifiSlashIcon!;
const ArrowClockwiseIcon = require('phosphor-react-native/src/icons/ArrowClockwise').ArrowClockwiseIcon!;
const WaveformIcon = require('phosphor-react-native/src/icons/Waveform').WaveformIcon!;
const DoorOpenIcon = require('phosphor-react-native/src/icons/DoorOpen').DoorOpenIcon!;
const NotePencilIcon = require('phosphor-react-native/src/icons/NotePencil').NotePencilIcon!;
const CameraIcon = require('phosphor-react-native/src/icons/Camera').CameraIcon!;
const FunnelIcon = require('phosphor-react-native/src/icons/Funnel').FunnelIcon!;
const CalendarIcon = require('phosphor-react-native/src/icons/Calendar').CalendarIcon!;
const HandWavingIcon = require('phosphor-react-native/src/icons/HandWaving').HandWavingIcon!;
const MinusCircleIcon = require('phosphor-react-native/src/icons/MinusCircle').MinusCircleIcon!;
const ChatCircleDotsIcon = require('phosphor-react-native/src/icons/ChatCircleDots').ChatCircleDotsIcon!;
const ChatTextIcon = require('phosphor-react-native/src/icons/ChatText').ChatTextIcon!;
const SparkleIcon = require('phosphor-react-native/src/icons/Sparkle').SparkleIcon!;
const CakeIcon = require('phosphor-react-native/src/icons/Cake').CakeIcon!;
const TranslateIcon = require('phosphor-react-native/src/icons/Translate').TranslateIcon!;
const CircleHalfIcon = require('phosphor-react-native/src/icons/CircleHalf').CircleHalfIcon!;
const NoteIcon = require('phosphor-react-native/src/icons/Note').NoteIcon!;
const XCircleIcon = require('phosphor-react-native/src/icons/XCircle').XCircleIcon!;

export const Icons = {
  House: HouseIcon,
  ChatsCircle: ChatsCircleIcon,
  Compass: CompassIcon,
  Bell: BellIcon,
  BellSlash: BellSlashIcon,
  BellSimple: BellSimpleIcon,
  UserCircle: UserCircleIcon,
  User: UserIcon,
  Users: UsersIcon,
  UsersThree: UsersThreeIcon,
  UserPlus: UserPlusIcon,
  UserMinus: UserMinusIcon,
  UserGear: UserGearIcon,
  Hash: HashIcon,
  SpeakerHigh: SpeakerHighIcon,
  SpeakerSlash: SpeakerSlashIcon,
  Megaphone: MegaphoneIcon,
  ChatsTeardrop: ChatsTeardropIcon,
  Images: ImagesIcon,
  Image: ImageIcon,
  Microphone: MicrophoneIcon,
  MicrophoneSlash: MicrophoneSlashIcon,
  Headphones: HeadphonesIcon,
  Phone: PhoneIcon,
  PhoneDisconnect: PhoneDisconnectIcon,
  PhoneIncoming: PhoneIncomingIcon,
  PhoneX: PhoneXIcon,
  VideoCamera: VideoCameraIcon,
  VideoCameraSlash: VideoCameraSlashIcon,
  Screencast: ScreencastIcon,
  Monitor: MonitorIcon,
  Gear: GearIcon,
  MagnifyingGlass: MagnifyingGlassIcon,
  Plus: PlusIcon,
  At: AtIcon,
  ArrowBendUpLeft: ArrowBendUpLeftIcon,
  Smiley: SmileyIcon,
  PushPin: PushPinIcon,
  Trash: TrashIcon,
  PencilSimple: PencilSimpleIcon,
  Copy: CopyIcon,
  Flag: FlagIcon,
  DotsThreeVertical: DotsThreeVerticalIcon,
  DotsThree: DotsThreeIcon,
  CaretDown: CaretDownIcon,
  CaretRight: CaretRightIcon,
  CaretLeft: CaretLeftIcon,
  CaretUp: CaretUpIcon,
  Paperclip: PaperclipIcon,
  PaperPlaneRight: PaperPlaneRightIcon,
  X: XIcon,
  Check: CheckIcon,
  CheckCircle: CheckCircleIcon,
  Lock: LockIcon,
  LockSimple: LockSimpleIcon,
  ShieldCheck: ShieldCheckIcon,
  ShieldWarning: ShieldWarningIcon,
  Shield: ShieldIcon,
  Prohibit: ProhibitIcon,
  SignOut: SignOutIcon,
  SignIn: SignInIcon,
  Eye: EyeIcon,
  EyeSlash: EyeSlashIcon,
  File: FileIcon,
  FileText: FileTextIcon,
  Link: LinkIcon,
  ArrowLeft: ArrowLeftIcon,
  ArrowRight: ArrowRightIcon,
  ArrowUp: ArrowUpIcon,
  ArrowDown: ArrowDownIcon,
  ArrowSquareOut: ArrowSquareOutIcon,
  Info: InfoIcon,
  Warning: WarningIcon,
  Crown: CrownIcon,
  Tag: TagIcon,
  Clock: ClockIcon,
  Moon: MoonIcon,
  Play: PlayIcon,
  Pause: PauseIcon,
  DownloadSimple: DownloadSimpleIcon,
  Envelope: EnvelopeIcon,
  Key: KeyIcon,
  DeviceMobile: DeviceMobileIcon,
  Palette: PaletteIcon,
  TextAa: TextAaIcon,
  Wheelchair: WheelchairIcon,
  Gavel: GavelIcon,
  Hourglass: HourglassIcon,
  Question: QuestionIcon,
  Globe: GlobeIcon,
  Sliders: SlidersIcon,
  ListBullets: ListBulletsIcon,
  ClipboardText: ClipboardTextIcon,
  ArrowsDownUp: ArrowsDownUpIcon,
  WifiSlash: WifiSlashIcon,
  ArrowClockwise: ArrowClockwiseIcon,
  Waveform: WaveformIcon,
  DoorOpen: DoorOpenIcon,
  NotePencil: NotePencilIcon,
  Camera: CameraIcon,
  Funnel: FunnelIcon,
  Calendar: CalendarIcon,
  HandWaving: HandWavingIcon,
  MinusCircle: MinusCircleIcon,
  ChatCircleDots: ChatCircleDotsIcon,
  ChatText: ChatTextIcon,
  Sparkle: SparkleIcon,
  Cake: CakeIcon,
  Translate: TranslateIcon,
  CircleHalf: CircleHalfIcon,
  Note: NoteIcon,
  XCircle: XCircleIcon,
};

export type IconName = keyof typeof Icons;
