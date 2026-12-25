import { afterEach, describe, expect, it, jest } from "@jest/globals"
import { act, fireEvent, screen } from "@testing-library/react-native"
import * as Linking from "expo-linking"
import { renderRouter } from "expo-router/testing-library"
import { Text } from "react-native"
import { useSessionStore } from "@/store/session-store"
import PairScreen from "@/app/pair"

// As expo-router's test library mocks it, with a link a test can set.
jest.mock("expo-linking", () => ({
  ...jest.requireActual<typeof import("expo-linking")>("expo-linking"),
  __esModule: true,
  createURL: (path: string) => `yourscheme://${path}`,
  resolveScheme: () => "yourscheme",
  addEventListener: () => ({ remove: () => undefined }),
  useURL: () => null,
}))

afterEach(() => {
  jest.restoreAllMocks()
})

describe("pairing screen", () => {
  it("offers the demo, which starts without a desktop", async () => {
    const router = renderRouter(
      {
        pair: PairScreen,
        "(tabs)/index": () => <Text>Chats</Text>,
      },
      { initialUrl: "/pair" }
    )
    await router
    expect(screen.getByText("Scan QR")).toBeTruthy()
    await fireEvent.press(screen.getByTestId("pair-demo"))
    expect(useSessionStore.getState().mode).toBe("demo")
    expect(await screen.findByText("Chats")).toBeTruthy()
    expect(router.getPathname()).toBe("/")
    useSessionStore.getState().exitDemo()
  })

  it("explains why the phone was signed out", async () => {
    useSessionStore.setState({
      notice: {
        kind: "session_ended",
        message: "The desktop signed this phone out. Pair it again.",
      },
    })
    await renderRouter({ pair: PairScreen }, { initialUrl: "/pair" })
    expect(screen.getByTestId("pair-notice")).toBeTruthy()
    expect(
      screen.getByText("The desktop signed this phone out. Pair it again.")
    ).toBeTruthy()
  })

  it("refuses a bare code without the desktop address", async () => {
    useSessionStore.setState({ notice: null, error: null })
    await renderRouter({ pair: PairScreen }, { initialUrl: "/pair" })
    await fireEvent.press(screen.getByTestId("pair-manual-tab"))
    await fireEvent.changeText(
      screen.getByTestId("pair-input"),
      "ABCD-EFGH-JKLM"
    )
    await fireEvent.press(screen.getByTestId("pair-connect"))
    expect(
      await screen.findByText("A bare code also needs the desktop address.")
    ).toBeTruthy()
  })

  it("keeps what is typed when an attempt fails after a pairing link", async () => {
    useSessionStore.setState({ state: "unpaired", notice: null, error: null })
    const link =
      "betterc0de://pair?endpoint=https%3A%2F%2Fremote.example.com&token=expired"
    jest.spyOn(Linking, "useURL").mockReturnValue(link)
    await renderRouter({ pair: PairScreen }, { initialUrl: "/pair" })
    const input = await screen.findByTestId("pair-input")
    expect(input.props.value).toBe(link)

    const typed = "http://192.168.1.20:3773/#token=typo"
    await fireEvent.changeText(input, typed)
    await fireEvent.press(screen.getByTestId("pair-connect"))
    expect(await screen.findByTestId("pair-error")).toBeTruthy()
    expect(screen.getByTestId("pair-input").props.value).toBe(typed)
  })

  it("pairs once with a code the camera reports twice", async () => {
    useSessionStore.setState({ state: "unpaired", notice: null, error: null })
    const pair = jest.fn(async () => {
      throw new Error("Not reachable.")
    })
    const { pair: usual } = useSessionStore.getState()
    useSessionStore.setState({ pair })
    let scan!: (result: { data: string }) => void
    const Camera = jest.requireMock<typeof import("expo-camera")>("expo-camera")
    jest
      .spyOn(Camera, "useCameraPermissions")
      .mockReturnValue([
        { granted: true, canAskAgain: true },
        jest.fn(),
      ] as unknown as ReturnType<typeof Camera.useCameraPermissions>)
    const { CameraView } = Camera
    Object.assign(Camera, {
      CameraView: (props: { onBarcodeScanned?: typeof scan }) => {
        if (props.onBarcodeScanned) scan = props.onBarcodeScanned
        return null
      },
    })
    try {
      await renderRouter({ pair: PairScreen }, { initialUrl: "/pair" })
      await fireEvent.press(screen.getByText("Open camera"))
      await act(async () => {
        scan({ data: "the code" })
        scan({ data: "the code" })
      })
      expect(pair).toHaveBeenCalledTimes(1)
    } finally {
      Object.assign(Camera, { CameraView })
      useSessionStore.setState({ pair: usual })
    }
  })
})
