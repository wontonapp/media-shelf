/**
 * Every icon in one place. Meaningful ones are layered with a group tone from
 * the family palette; small controls are line icons in the text colour.
 */
import { forwardRef } from 'react'
import type { KubaiIconComponent, KubaiIconProps } from 'kubai-icons-react'
import * as Kubai from 'kubai-icons-react'
import * as Duo from 'kubai-icons-react/duotone'
import * as Line from 'kubai-icons-react/line'

type Group = 'lulu' | 'system' | 'people' | 'time' | 'money' | 'work' | 'danger'

function tinted(Component: KubaiIconComponent, group: Group): KubaiIconComponent {
  const Icon = forwardRef<SVGSVGElement, KubaiIconProps>((props, ref) => (
    <Component ref={ref} trigger="parent" color={`var(--icon-${group})`} badgeColor="semantic" {...props} />
  ))
  Icon.displayName = Component.displayName
  return Icon as KubaiIconComponent
}

function stroked(Component: KubaiIconComponent, group: Group): KubaiIconComponent {
  const Icon = forwardRef<SVGSVGElement, KubaiIconProps>((props, ref) => (
    <Component ref={ref} trigger="parent" strokeWidth={1.75} color={`var(--icon-${group})`} {...props} />
  ))
  Icon.displayName = Component.displayName
  return Icon as KubaiIconComponent
}

function control(Component: KubaiIconComponent): KubaiIconComponent {
  const Icon = forwardRef<SVGSVGElement, KubaiIconProps>((props, ref) => (
    <Component ref={ref} trigger="parent" strokeWidth={1.75} {...props} />
  ))
  Icon.displayName = Component.displayName
  return Icon as KubaiIconComponent
}

export const Images = tinted(Kubai.Images, 'lulu')
export const Folder = tinted(Kubai.Folder, 'system')
export const FolderOpen = tinted(Kubai.FolderOpen, 'system')
export const Music = tinted(Kubai.Music, 'people')
export const Film = tinted(Kubai.Film, 'money')
export const AudioLines = tinted(Kubai.AudioLines, 'people')
export const FileVideo = tinted(Kubai.FileVideo, 'money')
export const FileText = tinted(Kubai.FileText, 'system')
export const FileGeneric = control(Line.File)
export const HardDrive = tinted(Kubai.HardDrive, 'system')
export const CircleAlert = tinted(Kubai.CircleAlert, 'danger')
export const Check = control(Line.Check)
export const ImagePlus = tinted(Duo.ImagePlus, 'work')
export const Upload = tinted(Duo.Upload, 'work')
export const FolderPlus = tinted(Duo.FolderPlus, 'work')
export const Download = tinted(Duo.Download, 'work')
export const LogOut = tinted(Kubai.LogOut, 'system')

export const ArrowLeft = control(Line.ArrowLeft)
export const ChevronRight = control(Line.ChevronRight)
export const Sun = control(Line.Sun)
export const Moon = control(Line.Moon)
export const Monitor = control(Line.Monitor)
export const X = control(Line.X)
export const Search = control(Line.Search)
export const MoreHorizontal = control(Line.MoreHorizontal)
export const Pencil = control(Line.Pencil)
export const Trash = control(Line.Trash)
export const Home = control(Line.Home)
export const Grid = control(Line.Grid)
export const List = control(Line.List)
export const Play = control(Line.Play)
export const Pause = control(Line.Pause)
export const SkipBack = control(Line.SkipBack)
export const SkipForward = control(Line.SkipForward)
export const Shuffle = control(Line.Shuffle)
export const LoaderCircle = control(Line.LoaderCircle)
export const RotateCw = control(Line.RotateCw)
export const Subtitles = control(Line.Subtitles)
export const Plus = control(Line.Plus)
export const ArrowUpRight = control(Line.ArrowUpRight)
export const ChevronDown = control(Line.ChevronDown)

export const FolderLine = stroked(Line.Folder, 'system')
export const FolderOpenLine = stroked(Line.FolderOpen, 'system')
export const AudioLinesLine = stroked(Line.AudioLines, 'people')
export const FileVideoLine = stroked(Line.FileVideo, 'money')
export const ImagesLine = stroked(Line.Images, 'lulu')
export const FileTextLine = stroked(Line.FileText, 'system')

export const UploadLine = control(Line.Upload)
export const FolderPlusLine = control(Line.FolderPlus)
